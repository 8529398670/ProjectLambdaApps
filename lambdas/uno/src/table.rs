//! Tables and hands as docs, and who may do what at them.

use serde::{ Deserialize , Serialize };
use serde_json::{ Value , json };
use uno_rules::{ Event , Game , Move , Phase , Wrong };

use crate::chance;
use crate::host::{ Failure , send };

/// How many events a table keeps, so that a page that was away for a moment can show them.
const EVENTS: usize = 60;
/// How often a move is tried again if somebody else was faster.
const TRIES: usize = 4;

/// Who called.
pub struct Caller {
	account: String ,
	/// The action that this call is a part of.
	action: String ,
}

impl Caller {
	/// Fails for somebody who never changes anything, and for what has no account.
	pub fn of( context: &Value ) -> Result<Self , Failure> {
		let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
		let caller = &context[ "caller" ];
		if !matches!( caller[ "role" ].as_str() , Some( "owner" | "admin" | "user" ) ) {
			return Err( Failure::new( 403 , "read_only" , "You can only watch." ) );
		}
		Ok( Self { account: text( &caller[ "id" ] ) , action: text( &context[ "action_id" ] ) } )
	}
}

/// The hidden doc of a game.
#[ derive( Serialize , Deserialize ) ]
struct Hidden {
	/// Who sits where. There is none for a computer player.
	accounts: Vec<Option<String>> ,
	maker: String ,
	game: Game ,
	/// Goes up with each change.
	version: u64 ,
	/// The newest events, and the number of the last one.
	events: Vec<Told> ,
	/// What was done last, in case the same call comes again.
	last: Option<Last> ,
	/// The game before the last card, if that can be taken back.
	before: Option<Box<Game>> ,
}

/// An event with its number.
#[ derive( Serialize , Deserialize ) ]
struct Told {
	n: u64 ,
	#[ serde( flatten ) ]
	event: Event ,
}

#[ derive( Serialize , Deserialize ) ]
struct Last {
	action: String ,
	seat: usize ,
	/// Whether it was taken back.
	is_undone: bool ,
}

struct Found {
	id: String ,
	revision: Value ,
	hidden: Hidden ,
}

fn no_table() -> Failure {
	Failure::new( 404 , "not_found" , "There is no such table." )
}

fn moved_on() -> Failure {
	Failure::new( 409 , "moved_on" , "The game is further on already." )
}

fn cannot_undo() -> Failure {
	Failure::new( 409 , "cannot_undo" , "This cannot be taken back any more." )
}

fn refused( wrong: Wrong ) -> Failure {
	let ( code , message ) = match wrong {
		Wrong::NotYourTurn => ( "not_your_turn" , "It is not your turn." ) ,
		Wrong::NotYourCard => ( "not_your_card" , "You do not have this card." ) ,
		Wrong::DoesNotFit => ( "does_not_fit" , "This card does not fit." ) ,
		Wrong::NoColor => ( "no_color" , "Say which color comes next." ) ,
		Wrong::NotNow => ( "not_now" , "This is not possible right now." ) ,
	};
	Failure::new( 409 , code , message )
}

impl Hidden {
	fn seat_of( &self , account: &str ) -> Option<usize> {
		self.accounts.iter().position( |one| one.as_deref() == Some( account ) )
	}

	fn tell( &mut self , events: Vec<Event> ) {
		let first = self.events.last().map_or( 1 , |last| last.n + 1 );
		self.events.extend( ( first.. ).zip( events ).map( |( n , event )| Told { n , event } ) );
		let old = self.events.len().saturating_sub( EVENTS );
		self.events.drain( ..old );
	}

	/// What everybody at the table sees. It is made field by field, so nothing gets in by mistake.
	fn table( &self ) -> Value {
		let game = &self.game;
		let players = game.players.iter().zip( &self.accounts ).map( |( player , account )| {
			json!( { "account": account , "cards": player.hand.len() , "score": player.score } )
		});
		json!( {
			"players": players.collect::<Vec<_>>() ,
			"maker": self.maker ,
			"version": self.version ,
			"phase": game.phase ,
			"round": game.round ,
			"target": game.target ,
			"winner": game.winner ,
			"points": game.points ,
			"now": game.shot() ,
			"events": self.events ,
		})
	}

	/// The hand of somebody, which only they can read.
	fn hand( &self , table: &str , seat: usize ) -> Value {
		let drawn = self.game.drawn.filter( |_| self.game.turn == seat );
		json!( { "table": table , "version": self.version , "cards": self.game.players[ seat ].hand , "drawn": drawn } )
	}

	/// The people with their seats.
	fn people( &self ) -> impl Iterator<Item = ( usize , &str )> {
		let all = self.accounts.iter().enumerate();
		all.filter_map( |( seat , account )| Some( ( seat , account.as_deref()? ) ) )
	}
}

fn hand_id( table: &str , seat: usize ) -> String {
	format!( "{table}.{seat}" )
}

fn find( table: &str ) -> Result<Found , Failure> {
	// A hand has the ID of its table with more behind it, and is no game.
	let mut doc = send( "docs.get" , &json!( { "collection": "hands" , "id": table } ) ).map_err(
		|Failure( error )| if error[ "code" ] == "not_found" { no_table() } else { Failure( error ) } ,
	)?;
	let hidden = serde_json::from_value( doc[ "data" ].take() ).map_err( |_| no_table() )?;
	Ok( Found { id: table.to_owned() , revision: doc[ "revision" ].take() , hidden } )
}

/// Saves all of it, unless somebody else saved something since it was read.
fn save( found: &Found ) -> Result<() , Failure> {
	let Found { id , revision , hidden } = found;
	let replace = |collection: &str , id: &str , data: Value| json!( { "verb": "docs.replace" , "input": { "collection": collection , "id": id , "data": data } } );
	let mut first = replace( "hands" , id , json!( hidden ) );
	first[ "input" ][ "base_revision" ] = revision.clone();
	let mut changes = vec![ first , replace( "tables" , id , hidden.table() ) ];
	for ( seat , _ ) in hidden.people() {
		changes.push( replace( "hands" , &hand_id( id , seat ) , hidden.hand( id , seat ) ) );
	}
	send( "docs.batch" , &json!( { "changes": changes } ) ).map( drop )
}

/// Reads a table, changes it and saves it. It starts over if somebody else was faster.
fn change<T>(
	table: &str ,
	mut work: impl FnMut( &mut Found ) -> Result<( T , bool ) , Failure> ,
) -> Result<T , Failure> {
	let mut left = TRIES;
	loop {
		left -= 1;
		let mut found = find( table )?;
		let ( result , is_changed ) = work( &mut found )?;
		if !is_changed {
			return Ok( result );
		}
		match save( &found ) {
			Ok( () ) => return Ok( result ) ,
			Err( Failure( error ) ) if left > 0 && error[ "code" ] == "changed" => {}
			Err( error ) => return Err( error ) ,
		}
	}
}

/// Deals a new game for the caller and those in `players`.
pub fn begin( caller: &Caller , input: &Value ) -> Result<Value , Failure> {
	let wrong = || Failure::new( 400 , "bad_players" , "Uno is for two to four different players." );
	let others = input[ "players" ].as_array().ok_or_else( wrong )?;
	let mut accounts = vec![ Some( caller.account.clone() ) ];
	for one in others {
		let one = one.as_str().ok_or_else( wrong )?;
		let account = ( one != "computer" ).then( || one.to_owned() );
		if account.is_some() && accounts.contains( &account ) {
			return Err( wrong() );
		}
		accounts.push( account );
	}
	if !( 2..=4 ).contains( &accounts.len() ) {
		return Err( wrong() );
	}
	let target =
		input[ "target" ].as_u64().and_then( |target| u32::try_from( target ).ok() ).unwrap_or( 500 );
	let computers: Vec<bool> = accounts.iter().map( Option::is_none ).collect();
	let mut events = Vec::new();
	let mut game = Game::new( &computers , target , &mut chance , &mut events );
	game.run_computers( &mut chance , &mut events );
	let mut hidden = Hidden {
		accounts ,
		maker: caller.account.clone() ,
		game ,
		version: 1 ,
		events: Vec::new() ,
		last: None ,
		before: None ,
	};
	hidden.tell( events );
	// The same action gives the same table, also if the call runs twice.
	let id = caller.action.clone();
	let people: Vec<&str> = hidden.people().map( |( _ , account )| account ).collect();
	let create = |collection: &str , id: &str , data: Value , seen_by: Value| json!( { "verb": "docs.create" , "input": { "collection": collection , "id": id , "data": data , "seen_by": seen_by } } );
	let mut table = create( "tables" , &id , hidden.table() , json!( people ) );
	// A card that somebody drags shows at the others.
	table[ "input" ][ "can_send" ] = json!( "readers" );
	let mut changes = vec![ create( "hands" , &id , json!( hidden ) , json!( "nobody" ) ) , table ];
	for ( seat , account ) in hidden.people() {
		changes.push( create(
			"hands" ,
			&hand_id( &id , seat ) ,
			hidden.hand( &id , seat ) ,
			json!( [ account ] ) ,
		));
	}
	match send( "docs.batch" , &json!( { "changes": changes } ) ) {
		Err( Failure( error ) ) if error[ "code" ] == "id_taken" => {
			return Ok( json!( { "table": id } ) );
		}
		done => done? ,
	};
	let invited: Vec<&str> =
		people.into_iter().filter( |account| *account != caller.account ).collect();
	if !invited.is_empty() {
		// The game is there, also if nobody could be told.
		let _ = send(
			"notices.send" ,
			&json!( {
				"to": invited , "title": "A new game" , "text": "Somebody began a game of Uno with you." ,
				"link": format!( "/table/{id}" ) , "tag": format!( "table:{id}" ) ,
				"doc": { "collection": "tables" , "id": id } ,
			}) ,
		);
	}
	Ok( json!( { "table": id } ) )
}

/// Makes a move for the caller, and then those of the computer players.
pub fn play(
	caller: &Caller ,
	table: &str ,
	chosen: Move ,
	version: Option<u64> ,
) -> Result<Value , Failure> {
	change( table , |found| {
		let hidden = &mut found.hidden;
		let seat = hidden.seat_of( &caller.account ).ok_or_else( no_table )?;
		// The same call came again, after its move was made.
		if hidden
			.last
			.as_ref()
			.is_some_and( |last| last.action == caller.action && !last.is_undone )
		{
			return Ok( ( json!( { "table": found.id , "version": hidden.version } ) , false ) );
		}
		if version.is_some_and( |version| version != hidden.version ) {
			return Err( moved_on() );
		}
		make( hidden , seat , chosen , &caller.action )?;
		Ok( ( json!( { "table": found.id , "version": hidden.version } ) , true ) )
	})
}

fn make( hidden: &mut Hidden , seat: usize , chosen: Move , action: &str ) -> Result<() , Failure> {
	let before = hidden.game.clone();
	let mut events = Vec::new();
	hidden.game.play( seat , chosen , &mut chance , &mut events ).map_err( refused )?;
	hidden.game.run_computers( &mut chance , &mut events );
	// A card can be taken back if nobody did anything because of it, and nobody saw another one.
	let is_alone =
		matches!( chosen , Move::Play { .. } )
			&& matches!( hidden.game.phase , Phase::Play )
			&& events.iter().all( |event| {
				matches!( event.kind , uno_rules::Kind::Played | uno_rules::Kind::Skipped )
			}) && events.iter().filter( |event| event.kind == uno_rules::Kind::Played ).count() == 1;
	hidden.before = is_alone.then( || Box::new( before ) );
	hidden.last = Some( Last { action: action.to_owned() , seat , is_undone: false } );
	hidden.version += 1;
	hidden.tell( events );
	Ok( () )
}

/// Takes back the last card of the caller, or puts it again. The host asks for this.
pub fn take_back( caller: &Caller , input: &Value ) -> Result<Value , Failure> {
	let action = input[ "action" ].as_str().unwrap_or_default();
	let first = &input[ "input" ];
	let is_undo = input[ "direction" ] == "undo";
	if first[ "action" ] != "play" {
		return Err( cannot_undo() );
	}
	let chosen = crate::read( first )?;
	change( first[ "table" ].as_str().unwrap_or_default() , |found| {
		let hidden = &mut found.hidden;
		let seat = hidden.seat_of( &caller.account ).ok_or_else( no_table )?;
		let last = hidden.last.as_ref().filter( |last| last.action == action && last.seat == seat );
		let is_undone = last.ok_or_else( cannot_undo )?.is_undone;
		// It was done already.
		if is_undone == is_undo {
			return Ok( ( json!( {} ) , false ) );
		}
		if !is_undo {
			make( hidden , seat , chosen , action )?;
			return Ok( ( json!( {} ) , true ) );
		}
		hidden.game = *hidden.before.take().ok_or_else( cannot_undo )?;
		hidden.last = Some( Last { action: action.to_owned() , seat , is_undone: true } );
		hidden.version += 1;
		Ok( ( json!( {} ) , true ) )
	})
}

/// Gives the seat of the caller to the computer. Once nobody is left, the game goes away.
pub fn leave( caller: &Caller , table: &str ) -> Result<Value , Failure> {
	let ( seat , others ) = change( table , |found| {
		let hidden = &mut found.hidden;
		let seat = hidden.seat_of( &caller.account ).ok_or_else( no_table )?;
		hidden.accounts[ seat ] = None;
		hidden.game.players[ seat ].is_computer = true;
		let others: Vec<String> =
			hidden.people().map( |( _ , account )| account.to_owned() ).collect();
		if !others.is_empty() {
			let mut events = Vec::new();
			hidden.game.run_computers( &mut chance , &mut events );
			hidden.tell( events );
		}
		( hidden.before , hidden.last ) = ( None , None );
		hidden.version += 1;
		Ok( ( ( seat , others ) , true ) )
	})?;
	let doc = |collection: &str , id: &str| json!( { "collection": collection , "id": id } );
	let delete = |collection: &str , id: &str| json!( { "verb": "docs.delete" , "input": doc( collection , id ) } );
	let mut changes = vec![ delete( "hands" , &hand_id( table , seat ) ) ];
	if others.is_empty() {
		changes.extend( [ delete( "hands" , table ) , delete( "tables" , table ) ] );
	} else {
		let mut input = doc( "tables" , table );
		input[ "seen_by" ] = json!( others );
		send( "docs.share" , &input )?;
	}
	send( "docs.batch" , &json!( { "changes": changes } ) )?;
	Ok( json!( { "table": table } ) )
}
