//! A game: who has what, and what a move does.

use std::mem;

use crate::{ Card , Color , Face , View , choose , deck , fitting , held };

/// How many cards everybody begins with.
pub const HAND: usize = 7;

#[ derive( Clone , Debug , Default , PartialEq , Eq ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
pub struct Player {
	/// Sorted.
	pub hand: Vec<Card> ,
	pub score: u32 ,
	pub is_computer: bool ,
}

#[ derive( Clone , Copy , Debug , PartialEq , Eq ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
#[ cfg_attr( feature = "serde" , serde( rename_all = "snake_case" ) ) ]
pub enum Phase {
	/// Somebody has to play or draw.
	Play ,
	/// Somebody drew a card that fits, and can play it or keep it.
	Drawn ,
	RoundOver ,
	Over ,
}

#[ derive( Clone , Debug , PartialEq , Eq ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
pub struct Game {
	/// The points that win. With 0 it is over after one round.
	pub target: u32 ,
	pub players: Vec<Player> ,
	/// Cards are drawn from its end.
	pub deck: Vec<Card> ,
	/// The last one lies on top.
	pub pile: Vec<Card> ,
	/// The color that is asked for.
	pub color: Color ,
	pub phase: Phase ,
	pub turn: usize ,
	pub is_forward: bool ,
	pub dealer: usize ,
	pub round: u32 ,
	pub drawn: Option<Card> ,
	/// How many turns in a row nobody could play or draw.
	pub stuck: usize ,
	/// Who won the last round, and how many points that gave.
	pub winner: Option<usize> ,
	pub points: u32 ,
}

#[ derive( Clone , Copy , Debug , PartialEq , Eq ) ]
pub enum Move {
	Play {
		card: Card ,
		color: Option<Color> ,
	} ,
	Draw ,
	/// Keeps the card that was drawn.
	Keep ,
	NextRound ,
}

/// Why a move is not allowed.
#[ derive( Clone , Copy , Debug , PartialEq , Eq ) ]
pub enum Wrong {
	NotYourTurn ,
	NotYourCard ,
	DoesNotFit ,
	NoColor ,
	NotNow ,
}

#[ derive( Clone , Copy , Debug , PartialEq , Eq ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
#[ cfg_attr( feature = "serde" , serde( rename_all = "snake_case" ) ) ]
pub enum Kind {
	/// A round began.
	Dealt ,
	Played ,
	Skipped ,
	/// One card, in their own turn.
	Drew ,
	/// Two or four because of a card.
	Took ,
	Kept ,
	/// The pile became the deck.
	Shuffled ,
	/// The round is over, and the game too if that was enough.
	Won ,
}

/// What everybody can see right after something happened.
#[ derive( Clone , Debug , PartialEq , Eq ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
pub struct Shot {
	pub top: Card ,
	pub color: Color ,
	pub turn: usize ,
	pub is_forward: bool ,
	pub deck: usize ,
	pub counts: Vec<usize> ,
}

/// Something that happened. It says nothing that not everybody at the table knows.
#[ derive( Clone , Debug , PartialEq , Eq ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
pub struct Event {
	pub seat: usize ,
	pub kind: Kind ,
	/// The one that was played.
	#[ cfg_attr( feature = "serde" , serde( default , skip_serializing_if = "Option::is_none" ) ) ]
	pub card: Option<Card> ,
	/// How many cards were drawn, or points won.
	pub count: u32 ,
	pub shot: Shot ,
}

/// Gives a number below the one that it gets, by chance.
pub type Chance<'a> = &'a mut dyn FnMut( usize ) -> usize;

fn shuffle( cards: &mut [ Card ] , chance: Chance<'_> ) {
	for at in ( 1..cards.len() ).rev() {
		cards.swap( at , chance( at + 1 ) );
	}
}

impl Game {
	/// Begins a game for two to four players. The first dealer is picked by chance.
	pub fn new(
		computers: &[ bool ] ,
		target: u32 ,
		chance: Chance<'_> ,
		events: &mut Vec<Event> ,
	) -> Self {
		let players =
			computers.iter().map( |&is_computer| Player { is_computer , ..Player::default() } );
		let mut game = Self {
			target ,
			players: players.collect() ,
			deck: Vec::new() ,
			pile: Vec::new() ,
			color: Color::ALL[ 0 ] ,
			phase: Phase::Play ,
			turn: 0 ,
			is_forward: true ,
			dealer: chance( computers.len() ) ,
			round: 0 ,
			drawn: None ,
			stuck: 0 ,
			winner: None ,
			points: 0 ,
		};
		game.deal( chance , events );
		game
	}

	fn deal( &mut self , chance: Chance<'_> , events: &mut Vec<Event> ) {
		self.deck = deck();
		shuffle( &mut self.deck , chance );
		for player in &mut self.players {
			player.hand = self.deck.split_off( self.deck.len() - HAND );
			player.hand.sort_unstable();
		}
		// The last number in the deck. There always is one, because four hands have 28 cards.
		let is_number = |card: &Card| matches!( card.face() , Face::Number( _ ) );
		let first = self.deck.iter().rposition( is_number ).map( |at| self.deck.remove( at ) );
		self.pile = first.into_iter().collect();
		self.color = self.top().color().unwrap_or( self.color );
		self.round += 1;
		self.is_forward = true;
		self.turn = self.after( self.dealer , 1 );
		self.phase = Phase::Play;
		( self.drawn , self.stuck , self.winner , self.points ) = ( None , 0 , None , 0 );
		self.note( events , self.dealer , Kind::Dealt , None , 0 );
	}

	/// The card that lies on top.
	pub fn top( &self ) -> Card {
		*self.pile.last().expect( "there is always a card" )
	}

	/// The seat that comes so many steps after another one.
	pub fn after( &self , seat: usize , steps: usize ) -> usize {
		let all = self.players.len();
		let steps = steps % all;
		( if self.is_forward { seat + steps } else { seat + all - steps } ) % all
	}

	/// What everybody can see.
	pub fn shot( &self ) -> Shot {
		Shot {
			top: self.top() ,
			color: self.color ,
			turn: self.turn ,
			is_forward: self.is_forward ,
			deck: self.deck.len() ,
			counts: self.players.iter().map( |player| player.hand.len() ).collect() ,
		}
	}

	fn note(
		&self ,
		events: &mut Vec<Event> ,
		seat: usize ,
		kind: Kind ,
		card: Option<Card> ,
		count: u32 ,
	) {
		events.push( Event { seat , kind , card , count , shot: self.shot() } );
	}

	/// Makes a move, or leaves everything as it was.
	///
	/// # Errors
	///
	/// If the rules do not allow it.
	pub fn play(
		&mut self ,
		seat: usize ,
		chosen: Move ,
		chance: Chance<'_> ,
		events: &mut Vec<Event> ,
	) -> Result<() , Wrong> {
		let is_on = matches!( self.phase , Phase::Play | Phase::Drawn );
		if chosen == Move::NextRound {
			if self.phase != Phase::RoundOver {
				return Err( Wrong::NotNow );
			}
			self.dealer = ( self.dealer + 1 ) % self.players.len();
			self.deal( chance , events );
			return Ok( () );
		}
		if !is_on {
			return Err( Wrong::NotNow );
		}
		if seat != self.turn {
			return Err( Wrong::NotYourTurn );
		}
		match ( chosen , self.phase ) {
			( Move::Play { card , color } , _ ) => self.put( seat , card , color , chance , events ) ,
			( Move::Draw , Phase::Play ) => {
				self.draw( seat , chance , events );
				Ok( () )
			}
			( Move::Keep , Phase::Drawn ) => {
				self.drawn = None;
				self.phase = Phase::Play;
				self.turn = self.after( seat , 1 );
				self.note( events , seat , Kind::Kept , None , 0 );
				Ok( () )
			}
			_ => Err( Wrong::NotNow ) ,
		}
	}

	fn put(
		&mut self ,
		seat: usize ,
		card: Card ,
		color: Option<Color> ,
		chance: Chance<'_> ,
		events: &mut Vec<Event> ,
	) -> Result<() , Wrong> {
		let hand = &self.players[ seat ].hand;
		let at = hand.iter().position( |one| *one == card ).ok_or( Wrong::NotYourCard )?;
		if fitting( held( hand ) , self.top() , self.color , self.drawn ) >> card.kind() & 1 == 0 {
			return Err( Wrong::DoesNotFit );
		}
		self.color = card.color().or( color ).ok_or( Wrong::NoColor )?;
		self.players[ seat ].hand.remove( at );
		self.pile.push( card );
		( self.drawn , self.stuck , self.phase ) = ( None , 0 , Phase::Play );
		let face = card.face();
		if face == Face::Reverse {
			self.is_forward = !self.is_forward;
		}
		let next = self.after( seat , 1 );
		self.turn = next;
		self.note( events , seat , Kind::Played , Some( card ) , 0 );
		let takes = match face {
			Face::DrawTwo => 2 ,
			Face::DrawFour => 4 ,
			_ => 0 ,
		};
		let is_out = self.players[ seat ].hand.is_empty();
		if takes > 0 {
			self.turn = self.after( next , 1 );
			let count = self.take( next , takes , chance , events );
			self.note( events , next , Kind::Took , None , count );
		} else if !is_out
			&& ( face == Face::Skip || face == Face::Reverse && self.players.len() == 2 )
		{
			// Between two, a card that turns around skips the other one.
			self.turn = self.after( next , 1 );
			self.note( events , next , Kind::Skipped , None , 0 );
		}
		if is_out {
			self.end( seat , events );
		}
		Ok( () )
	}

	/// Gives somebody up to so many cards, and says how many there were.
	fn take(
		&mut self ,
		seat: usize ,
		count: u32 ,
		chance: Chance<'_> ,
		events: &mut Vec<Event> ,
	) -> u32 {
		for taken in 0..count {
			if self.lift( seat , chance , events ).is_none() {
				return taken;
			}
		}
		count
	}

	fn lift( &mut self , seat: usize , chance: Chance<'_> , events: &mut Vec<Event> ) -> Option<Card> {
		if self.deck.is_empty() && self.pile.len() > 1 {
			let top = self.pile.split_off( self.pile.len() - 1 );
			self.deck = mem::replace( &mut self.pile , top );
			shuffle( &mut self.deck , chance );
			self.note( events , seat , Kind::Shuffled , None , 0 );
		}
		let card = self.deck.pop()?;
		let hand = &mut self.players[ seat ].hand;
		hand.insert( hand.partition_point( |one| *one < card ) , card );
		Some( card )
	}

	fn draw( &mut self , seat: usize , chance: Chance<'_> , events: &mut Vec<Event> ) {
		let card = self.lift( seat , chance , events );
		let hand = held( &self.players[ seat ].hand );
		let fits =
			card.is_some_and( |card| fitting( hand , self.top() , self.color , Some( card ) ) != 0 );
		if fits {
			( self.phase , self.drawn ) = ( Phase::Drawn , card );
		} else {
			self.turn = self.after( seat , 1 );
		}
		self.stuck = if card.is_some() { 0 } else { self.stuck + 1 };
		self.note( events , seat , Kind::Drew , None , card.is_some().into() );
		// Twice around the table without a card to draw or play: nobody will have one.
		if self.stuck >= 2 * self.players.len() {
			let points = |seat: &usize| worth( &self.players[ *seat ].hand );
			let least = ( 0..self.players.len() ).min_by_key( points ).unwrap_or( seat );
			self.end( least , events );
		}
	}

	/// Ends the round. The winner gets what the others still have.
	fn end( &mut self , winner: usize , events: &mut Vec<Event> ) {
		let others = self.players.iter().enumerate().filter( |( seat , _ )| *seat != winner );
		self.points = others.map( |( _ , player )| worth( &player.hand ) ).sum();
		self.winner = Some( winner );
		self.players[ winner ].score += self.points;
		let is_over = self.players[ winner ].score >= self.target;
		self.phase = if is_over { Phase::Over } else { Phase::RoundOver };
		self.note( events , winner , Kind::Won , None , self.points );
	}

	/// Plays for the computer until a person has to do something, or the round is over.
	pub fn run_computers( &mut self , chance: Chance<'_> , events: &mut Vec<Event> ) {
		while matches!( self.phase , Phase::Play | Phase::Drawn )
			&& self.players[ self.turn ].is_computer
		{
			let chosen = choose( &self.view( self.turn ) );
			self.play( self.turn , chosen , chance , events ).expect( "the computer knows the rules" );
		}
	}

	/// What one player knows. The computer decides with nothing else.
	pub fn view( &self , seat: usize ) -> View<'_> {
		View { hand: &self.players[ seat ].hand , shot: self.shot() , seat , drawn: self.drawn }
	}
}

fn worth( hand: &[ Card ] ) -> u32 {
	hand.iter().map( |card| card.points() ).sum()
}
