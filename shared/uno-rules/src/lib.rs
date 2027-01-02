//! The rules of Uno, for two to four players. The lambda decides with them, and the page uses
//! `playable` to dim what does not fit. Nothing here knows of the host.
//!
//! These are the usual rules, with three things made simpler: the first card is always a number, a
//! wild draw four can only be played by somebody without the color that is asked for, so nobody
//! challenges one, and nobody has to call out that they have one card left.

mod cards;
mod computer;
mod game;

pub use cards::{ Card , Color , Face , Unknown , deck };
pub use computer::{ View , choose };
pub use game::{ Event , Game , HAND , Kind , Move , Phase , Player , Shot , Wrong };

/// Which kinds of a hand can be put on a card, as one bit for each kind, as in `held`. `color` is the
/// one that is asked for. If `drawn` is a card, only that one can be played.
pub fn fitting( held: u64 , top: Card , color: Color , drawn: Option<Card> ) -> u64 {
	let kinds = ( 0..Card::KINDS ).filter_map( Card::of_kind );
	let has = |card: &Card| held >> card.kind() & 1 == 1;
	let has_color = kinds.clone().filter( has ).any( |card| card.color() == Some( color ) );
	kinds.filter( has )
		.filter( |card| drawn.is_none_or( |drawn| drawn == *card ) )
		.filter( |card| match card.face() {
			Face::Wild => true ,
			Face::DrawFour => !has_color ,
			face => card.color() == Some( color ) || top.color().is_some() && face == top.face() ,
		})
		.fold( 0 , |all , card| all | 1 << card.kind() )
}

/// A hand as `fitting` takes it.
pub fn held( hand: &[ Card ] ) -> u64 {
	hand.iter().fold( 0 , |all , card| all | 1 << card.kind() )
}

/// `fitting` for the page. `drawn` is 255 if no card was just drawn. Nothing fits a card or a color
/// that there is not.
#[ cfg( target_arch = "wasm32" ) ]
#[ unsafe( no_mangle ) ]
pub extern "C" fn playable( held: u64 , top: u8 , color: u8 , drawn: u8 ) -> u64 {
	let color = Color::ALL.get( usize::from( color ) );
	match ( Card::of_kind( top ) , color ) {
		( Some( top ) , Some( &color ) ) => fitting( held , top , color , Card::of_kind( drawn ) ) ,
		_ => 0 ,
	}
}
