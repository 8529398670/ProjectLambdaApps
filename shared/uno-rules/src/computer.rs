//! How the computer plays. It gets what a person in its seat would see, and no other hand.

use std::cmp::Reverse;

use crate::{ Card , Color , Face , Move , Shot , fitting , held };

/// What one player knows.
#[ derive( Debug ) ]
pub struct View<'a> {
	pub hand: &'a [ Card ] ,
	pub shot: Shot ,
	pub seat: usize ,
	pub drawn: Option<Card> ,
}

/// Picks a move that the rules allow.
pub fn choose( view: &View<'_> ) -> Move {
	let fits = fitting( held( view.hand ) , view.shot.top , view.shot.color , view.drawn );
	let cards = view.hand.iter().copied().filter( |card| fits >> card.kind() & 1 == 1 );
	match cards.max_by_key( |card| ( worth( view , *card ) , Reverse( *card ) ) ) {
		Some( card ) => {
			let color = card.color().is_none().then( || most_of( view.hand ) );
			Move::Play { card , color }
		}
		None if view.drawn.is_some() => Move::Keep ,
		None => Move::Draw ,
	}
}

/// How good it is to play a card now.
fn worth( view: &View<'_> , card: Card ) -> i32 {
	let counts = &view.shot.counts;
	let all = counts.len();
	let next = counts[ ( view.seat + if view.shot.is_forward { 1 } else { all - 1 } ) % all ];
	let others = counts.iter().enumerate().filter( |( seat , _ )| *seat != view.seat );
	let least = others.map( |( _ , count )| *count ).min().unwrap_or( 0 );
	let points = i32::try_from( card.points() ).unwrap_or( 0 );
	// What goes on with the color of which there are the most is the easiest to follow.
	let same = view.hand.iter().filter( |one| one.color() == card.color() ).count();
	let mut worth = match card.color() {
		Some( _ ) => 20 * i32::try_from( same ).unwrap_or( 0 ) + points ,
		// A wild one is kept for when nothing else fits.
		None => -300 ,
	};
	if !matches!( card.face() , Face::Number( _ ) | Face::Wild ) && next <= 2 {
		worth += 250;
	}
	if least <= 2 {
		worth += 3 * points;
	}
	// The last card should be one that nearly always fits.
	if view.hand.len() == 2 && view.hand.iter().any( |one| *one != card && one.color().is_none() ) {
		worth += 400;
	}
	worth
}

/// The color of which there are the most.
fn most_of( hand: &[ Card ] ) -> Color {
	let count = |color: Color| hand.iter().filter( |card| card.color() == Some( color ) ).count();
	let [ first , others @ .. ] = Color::ALL;
	others
		.into_iter()
		.fold( first , |best , color| if count( color ) > count( best ) { color } else { best } )
}
