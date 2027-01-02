//! The 108 cards.

use std::fmt;
use std::str::FromStr;

/// The letters of the colors, in the order in which a hand is sorted.
const COLORS: &[ u8; 4 ] = b"RYGB";
/// The faces that a color has: the numbers, skip, reverse and draw two.
const FACES: &[ u8; 13 ] = b"0123456789SVD";

/// One of the four colors.
#[ derive( Clone , Copy , Debug , PartialEq , Eq , PartialOrd , Ord ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
#[ cfg_attr( feature = "serde" , serde( into = "String" , try_from = "String" ) ) ]
pub struct Color( u8 );

/// A kind of card, such as `R7`, `GS` (skip), `BV` (reverse), `YD` (draw two), `W` (wild) or `F` (wild
/// draw four). Cards of the same kind are not told apart.
#[ derive( Clone , Copy , Debug , PartialEq , Eq , PartialOrd , Ord ) ]
#[ cfg_attr( feature = "serde" , derive( serde::Serialize , serde::Deserialize ) ) ]
#[ cfg_attr( feature = "serde" , serde( into = "String" , try_from = "String" ) ) ]
pub struct Card( u8 );

/// What a text says that is no card and no color.
#[ derive( Clone , Copy , Debug , PartialEq , Eq ) ]
pub struct Unknown;

/// What a card does.
#[ derive( Clone , Copy , Debug , PartialEq , Eq ) ]
pub enum Face {
	Number( u8 ) ,
	Skip ,
	Reverse ,
	DrawTwo ,
	Wild ,
	DrawFour ,
}

impl Color {
	pub const ALL: [ Self; 4 ] = [ Self( 0 ) , Self( 1 ) , Self( 2 ) , Self( 3 ) ];

	/// Its place in `ALL`.
	pub fn place( self ) -> usize {
		self.0.into()
	}
}

impl Card {
	pub const WILD: Self = Self( 52 );
	pub const DRAW_FOUR: Self = Self( 53 );
	/// How many kinds there are.
	pub const KINDS: u8 = 54;

	/// The kind with this number, which is below `KINDS`.
	pub fn of_kind( kind: u8 ) -> Option<Self> {
		( kind < Self::KINDS ).then_some( Self( kind ) )
	}

	/// Its number, which also is its place in a sorted hand.
	pub fn kind( self ) -> u8 {
		self.0
	}

	/// There is none for the wild ones.
	pub fn color( self ) -> Option<Color> {
		( self.0 < 52 ).then_some( Color( self.0 / 13 ) )
	}

	pub fn face( self ) -> Face {
		match self.0 {
			52 => Face::Wild ,
			53 => Face::DrawFour ,
			other => match other % 13 {
				10 => Face::Skip ,
				11 => Face::Reverse ,
				12 => Face::DrawTwo ,
				number => Face::Number( number ) ,
			} ,
		}
	}

	/// What it is worth to the winner if somebody else still has it.
	pub fn points( self ) -> u32 {
		match self.face() {
			Face::Number( number ) => number.into() ,
			Face::Skip | Face::Reverse | Face::DrawTwo => 20 ,
			Face::Wild | Face::DrawFour => 50 ,
		}
	}

	/// How many of its kind are in the deck.
	pub fn copies( self ) -> usize {
		match self.face() {
			Face::Number( 0 ) => 1 ,
			Face::Wild | Face::DrawFour => 4 ,
			_ => 2 ,
		}
	}
}

/// Every card, in order.
pub fn deck() -> Vec<Card> {
	( 0..Card::KINDS ).flat_map( |kind| vec![ Card( kind ); Card( kind ).copies() ] ).collect()
}

impl fmt::Display for Color {
	fn fmt( &self , out: &mut fmt::Formatter<'_> ) -> fmt::Result {
		write!( out , "{}" , char::from( COLORS[ self.place() ] ) )
	}
}

impl fmt::Display for Card {
	fn fmt( &self , out: &mut fmt::Formatter<'_> ) -> fmt::Result {
		match self.color() {
			Some( color ) => {
				write!( out , "{color}{}" , char::from( FACES[ usize::from( self.0 % 13 ) ] ) )
			}
			None => out.write_str( if *self == Self::WILD { "W" } else { "F" } ) ,
		}
	}
}

impl FromStr for Color {
	type Err = Unknown;

	fn from_str( text: &str ) -> Result<Self , Unknown> {
		Self::ALL.into_iter().find( |color| color.to_string() == text ).ok_or( Unknown )
	}
}

impl FromStr for Card {
	type Err = Unknown;

	fn from_str( text: &str ) -> Result<Self , Unknown> {
		( 0..Self::KINDS ).map( Card ).find( |card| card.to_string() == text ).ok_or( Unknown )
	}
}

impl fmt::Display for Unknown {
	fn fmt( &self , out: &mut fmt::Formatter<'_> ) -> fmt::Result {
		out.write_str( "there is no such card or color" )
	}
}

impl From<Color> for String {
	fn from( color: Color ) -> Self {
		color.to_string()
	}
}

impl From<Card> for String {
	fn from( card: Card ) -> Self {
		card.to_string()
	}
}

impl TryFrom<String> for Color {
	type Error = Unknown;

	fn try_from( text: String ) -> Result<Self , Unknown> {
		text.parse()
	}
}

impl TryFrom<String> for Card {
	type Error = Unknown;

	fn try_from( text: String ) -> Result<Self , Unknown> {
		text.parse()
	}
}
