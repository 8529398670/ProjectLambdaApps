//! Uno. Only this lambda writes the collections `tables` and `hands`, so nobody gets around the rules.
//!
//! A game is one hidden doc in `hands`, with the ID of its table, that nobody can read. What people see
//! is made from it with each move: the doc in `tables`, and a hand for each person in `hands`.

mod host;
mod table;

use std::io;

use host::Failure;
use serde_json::{ Value , json };
use table::{ Caller , begin , leave , take_back };
use uno_rules::{ Game , Move , Phase };

/// Gives a number below `below`, which nobody can guess.
pub fn chance( below: usize ) -> usize {
	let below = below as u64;
	// What is over the last whole multiple would make small numbers likelier.
	let most = u64::MAX - u64::MAX % below;
	loop {
		let number = getrandom::u64().expect( "the host gives randomness" );
		if number < most {
			return usize::try_from( number % below ).expect( "it is below a usize" );
		}
	}
}

/// Plays a game among computer players and saves nothing, which the host asks for before a new version
/// goes live.
fn check() -> Result<Value , Failure> {
	let mut events = Vec::new();
	let mut game = Game::new( &[ true; 4 ] , 0 , &mut chance , &mut events );
	game.run_computers( &mut chance , &mut events );
	if game.phase != Phase::Over {
		return Err( Failure::new( 500 , "not_over" , "The game did not end." ) );
	}
	Ok( json!( { "moves": events.len() } ) )
}

fn run( input: &Value , context: &Value ) -> Result<Value , Failure> {
	let caller = Caller::of( context );
	// The host calls it in this way to take back an action, or to do it again.
	if input[ "direction" ].is_string() {
		return take_back( &caller? , input );
	}
	let text = |name: &str| input[ name ].as_str().unwrap_or_default();
	let chosen = match text( "action" ) {
		"check" => return check() ,
		"new" => return begin( &caller? , input ) ,
		"leave" => return leave( &caller? , text( "table" ) ) ,
		_ => read( input )? ,
	};
	table::play( &caller? , text( "table" ) , chosen , input[ "version" ].as_u64() )
}

/// The move that an input is about.
fn read( input: &Value ) -> Result<Move , Failure> {
	let text = |name: &str| input[ name ].as_str().unwrap_or_default();
	match text( "action" ) {
		"play" => {
			let wrong = || Failure::new( 400 , "no_card" , "The move does not say which card." );
			Ok( Move::Play {
				card: text( "card" ).parse().map_err( |_| wrong() )? ,
				color: text( "color" ).parse().ok() ,
			})
		}
		"draw" => Ok( Move::Draw ) ,
		"keep" => Ok( Move::Keep ) ,
		"next" => Ok( Move::NextRound ) ,
		_ => Err( Failure::new( 400 , "bad_action" , "There is no such action." ) ) ,
	}
}

fn main() {
	let answer = match serde_json::from_reader::<_ , Value>( io::stdin() ) {
		Ok( call ) => match run( &call[ "input" ] , &call[ "context" ] ) {
			Ok( result ) => json!( { "result": result } ) ,
			Err( Failure( error ) ) => json!( { "error": error } ) ,
		} ,
		Err( error ) => panic!( "the call is not JSON: {error}" ) ,
	};
	println!( "{answer}" );
}
