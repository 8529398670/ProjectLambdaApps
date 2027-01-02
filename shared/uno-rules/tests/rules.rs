//! The rules, and 10,000 games among computer players.

use uno_rules::{ Card , Color , Event , Game , HAND , Kind , Move , Phase , Wrong , deck , fitting , held };

/// Numbers that look like chance and are the same each time.
fn chance( mut seed: u64 ) -> impl FnMut( usize ) -> usize {
	move |below| {
		seed = seed.wrapping_add( 0x9E37_79B9_7F4A_7C15 );
		let mut mixed = seed;
		mixed = ( mixed ^ mixed >> 30 ).wrapping_mul( 0xBF58_476D_1CE4_E5B9 );
		mixed = ( mixed ^ mixed >> 27 ).wrapping_mul( 0x94D0_49BB_1331_11EB );
		usize::try_from( ( mixed ^ mixed >> 31 ) % below as u64 ).unwrap()
	}
}

fn cards( text: &str ) -> Vec<Card> {
	let mut all: Vec<Card> = text.split_whitespace().map( |one| one.parse().unwrap() ).collect();
	all.sort_unstable();
	all
}

fn card( text: &str ) -> Card {
	text.parse().unwrap()
}

fn color( text: &str ) -> Color {
	text.parse().unwrap()
}

/// A game in the middle, with the first player's turn. Every card that nobody has is in the deck.
fn game( hands: &[ &str ] , top: &str ) -> Game {
	let mut game = Game::new( &vec![ false; hands.len() ] , 500 , &mut chance( 1 ) , &mut Vec::new() );
	let mut left = deck();
	let mut lift = |card: Card| {
		left.remove( left.iter().position( |one| *one == card ).unwrap() );
		card
	};
	for ( player , hand ) in game.players.iter_mut().zip( hands ) {
		player.hand = cards( hand ).into_iter().map( &mut lift ).collect();
	}
	game.pile = vec![ lift( card( top ) ) ];
	game.color = card( top ).color().unwrap();
	game.deck = left;
	game.turn = 0;
	game
}

fn play( game: &mut Game , seat: usize , chosen: Move ) -> Result<Vec<Event> , Wrong> {
	let before = game.clone();
	let mut events = Vec::new();
	let done = game.play( seat , chosen , &mut chance( 5 ) , &mut events );
	if done.is_err() {
		assert_eq!( *game , before , "a move that is refused changes nothing" );
	}
	is_whole( game );
	done.map( |()| events )
}

fn put( text: &str ) -> Move {
	Move::Play { card: card( text ) , color: None }
}

fn put_wild( text: &str , asked: &str ) -> Move {
	Move::Play { card: card( text ) , color: Some( color( asked ) ) }
}

/// Every card is somewhere exactly once.
fn is_whole( game: &Game ) {
	let hands = game.players.iter().flat_map( |player| &player.hand );
	let mut all: Vec<Card> = hands.chain( &game.deck ).chain( &game.pile ).copied().collect();
	all.sort_unstable();
	assert_eq!( all , deck() );
}

fn kinds( events: &[ Event ] ) -> Vec<( usize , Kind )> {
	events.iter().map( |event| ( event.seat , event.kind ) ).collect()
}

#[ test ]
fn the_deck_is_right() {
	let all = deck();
	assert_eq!( all.len() , 108 );
	assert_eq!( all.iter().map( |card| card.points() ).sum::<u32>() , 4 * ( 2 * 45 + 6 * 20 ) + 8 * 50 );
	for card in all {
		assert_eq!( card.to_string().parse() , Ok( card ) );
	}
	assert!(
		"R10".parse::<Card>().is_err()
			&& "".parse::<Card>().is_err()
			&& "P".parse::<Color>().is_err()
	);
}

#[ test ]
fn what_fits() {
	let fits = |hand: &str , top: &str , asked: &str , drawn: Option<&str>| {
		let hand = cards( hand );
		let bits = fitting( held( &hand ) , card( top ) , color( asked ) , drawn.map( card ) );
		let found = hand.iter().filter( |card| bits >> card.kind() & 1 == 1 );
		found.map( ToString::to_string ).collect::<Vec<_>>().join( " " )
	};
	assert_eq!( fits( "R1 Y7 G2 W F" , "R7" , "R" , None ) , "R1 Y7 W" );
	// The draw four only without the color that is asked for.
	assert_eq!( fits( "Y1 G2 F" , "R7" , "R" , None ) , "F" );
	assert_eq!( fits( "Y1 G2 F" , "W" , "G" , None ) , "G2" );
	// After a wild one only the color counts.
	assert_eq!( fits( "Y1 BS W" , "F" , "B" , None ) , "BS W" );
	assert_eq!( fits( "YS GV BD" , "RS" , "R" , None ) , "YS" );
	// A card that was drawn is the only one that can be played.
	assert_eq!( fits( "R1 R2 W" , "R7" , "R" , Some( "R2" ) ) , "R2" );
	assert_eq!( fits( "R1 G2 F" , "R7" , "R" , Some( "F" ) ) , "" );
}

#[ test ]
fn what_the_cards_do() {
	let hands = [ "R1 RS RV RD W F G5" , "B1 B2" , "B3 B4" , "B5 B6" ];
	let mut one = game( &hands , "R7" );
	assert_eq!( kinds( &play( &mut one , 0 , put( "R1" ) ).unwrap() ) , [ ( 0 , Kind::Played ) ] );
	assert_eq!( one.turn , 1 );

	let mut one = game( &hands , "R7" );
	assert_eq!(
		kinds( &play( &mut one , 0 , put( "RS" ) ).unwrap() ) ,
		[ ( 0 , Kind::Played ) , ( 1 , Kind::Skipped ) ]
	);
	assert_eq!( one.turn , 2 );

	let mut one = game( &hands , "R7" );
	assert_eq!( kinds( &play( &mut one , 0 , put( "RV" ) ).unwrap() ) , [ ( 0 , Kind::Played ) ] );
	assert_eq!( ( one.turn , one.is_forward ) , ( 3 , false ) );

	let mut one = game( &hands , "R7" );
	let events = play( &mut one , 0 , put( "RD" ) ).unwrap();
	assert_eq!( kinds( &events ) , [ ( 0 , Kind::Played ) , ( 1 , Kind::Took ) ] );
	assert_eq!( ( events[ 1 ].count , one.players[ 1 ].hand.len() , one.turn ) , ( 2 , 4 , 2 ) );

	let mut one = game( &hands , "B7" );
	assert_eq!( play( &mut one , 0 , put( "F" ) ) , Err( Wrong::NoColor ) );
	play( &mut one , 0 , put_wild( "F" , "G" ) ).unwrap();
	assert_eq!( ( one.color , one.players[ 1 ].hand.len() , one.turn ) , ( color( "G" ) , 6 , 2 ) );

	// Between two, both skip the other one.
	for name in [ "RS" , "RV" ] {
		let mut one = game( &hands[ ..2 ] , "R7" );
		play( &mut one , 0 , put( name ) ).unwrap();
		assert_eq!( one.turn , 0 );
	}
}

#[ test ]
fn what_is_refused() {
	let mut one = game( &[ "R1 G5 F" , "B1 B2" ] , "R7" );
	assert_eq!( play( &mut one , 1 , put( "B1" ) ) , Err( Wrong::NotYourTurn ) );
	assert_eq!( play( &mut one , 0 , put( "B1" ) ) , Err( Wrong::NotYourCard ) );
	assert_eq!( play( &mut one , 0 , put( "G5" ) ) , Err( Wrong::DoesNotFit ) );
	assert_eq!( play( &mut one , 0 , put_wild( "F" , "G" ) ) , Err( Wrong::DoesNotFit ) );
	assert_eq!( play( &mut one , 0 , Move::Keep ) , Err( Wrong::NotNow ) );
	assert_eq!( play( &mut one , 0 , Move::NextRound ) , Err( Wrong::NotNow ) );
}

#[ test ]
fn drawing() {
	let mut one = game( &[ "G5" , "B1 B2" ] , "R7" );
	let place = one.deck.iter().position( |one| *one == card( "R2" ) ).unwrap();
	let last = one.deck.len() - 1;
	one.deck.swap( place , last );
	play( &mut one , 0 , Move::Draw ).unwrap();
	assert_eq!( ( one.phase , one.turn , one.drawn ) , ( Phase::Drawn , 0 , Some( card( "R2" ) ) ) );
	assert_eq!( play( &mut one , 0 , Move::Draw ) , Err( Wrong::NotNow ) );
	assert_eq!( play( &mut one , 0 , put( "G5" ) ) , Err( Wrong::DoesNotFit ) );
	let mut other = one.clone();
	play( &mut one , 0 , put( "R2" ) ).unwrap();
	assert_eq!( one.turn , 1 );
	play( &mut other , 0 , Move::Keep ).unwrap();
	assert_eq!( ( other.turn , other.players[ 0 ].hand.len() , other.drawn ) , ( 1 , 2 , None ) );

	// The pile becomes the deck, and the card on top stays.
	let mut one = game( &[ "G5" , "B1 B2" ] , "R7" );
	let under = std::mem::take( &mut one.deck );
	one.pile.splice( 0..0 , under );
	let events = play( &mut one , 0 , Move::Draw ).unwrap();
	assert_eq!( events[ 0 ].kind , Kind::Shuffled );
	assert_eq!( ( one.pile.len() , one.top() ) , ( 1 , card( "R7" ) ) );
}

#[ test ]
fn the_end_of_a_round() {
	// Whoever goes out with a draw two gets those two cards as well.
	let mut one = game( &[ "RD" , "B1 B2" , "W G9" ] , "R7" );
	play( &mut one , 0 , put( "RD" ) ).unwrap();
	let drawn: u32 = one.players[ 1 ].hand.iter().map( |card| card.points() ).sum();
	assert_eq!( one.players[ 1 ].hand.len() , 4 );
	assert_eq!( ( one.phase , one.winner , one.points ) , ( Phase::RoundOver , Some( 0 ) , drawn + 59 ) );
	assert_eq!( play( &mut one , 1 , put( "B1" ) ) , Err( Wrong::NotNow ) );
	let score = one.players[ 0 ].score;
	play( &mut one , 2 , Move::NextRound ).unwrap();
	assert_eq!( ( one.round , one.phase , one.players[ 0 ].score ) , ( 2 , Phase::Play , score ) );
	assert!( one.players.iter().all( |player| player.hand.len() == HAND ) );

	let mut one = game( &[ "R1" , "W W" ] , "R7" );
	one.players[ 0 ].score = 400;
	play( &mut one , 0 , put( "R1" ) ).unwrap();
	assert_eq!( ( one.phase , one.players[ 0 ].score ) , ( Phase::Over , 500 ) );
	assert_eq!( play( &mut one , 0 , Move::NextRound ) , Err( Wrong::NotNow ) );
}

#[ test ]
fn nobody_can_go_on() {
	let mut one = game( &[ "G5" , "B1 B2" ] , "R7" );
	one.players[ 0 ].hand.extend( std::mem::take( &mut one.deck ) );
	one.players[ 0 ].hand.sort_unstable();
	for turn in 0..4 {
		assert_eq!( one.phase , Phase::Play );
		play( &mut one , turn % 2 , Move::Draw ).unwrap();
	}
	assert_eq!( ( one.phase , one.winner ) , ( Phase::Over , Some( 1 ) ) );
}

#[ test ]
fn ten_thousand_games() {
	let ( mut moves , mut wins ) = ( 0_u64 , [ 0_u32; 4 ] );
	for seed in 0..10_000 {
		let mut chance = chance( seed );
		let count = 2 + usize::try_from( seed % 3 ).unwrap();
		let mut events = Vec::new();
		let mut game = Game::new(
			&vec![ true; count ] ,
			if seed % 10 == 0 { 500 } else { 0 } ,
			&mut chance ,
			&mut events ,
		);
		is_whole( &game );
		while game.phase != Phase::Over {
			let chosen = if game.phase == Phase::RoundOver {
				Move::NextRound
			} else {
				uno_rules::choose( &game.view( game.turn ) )
			};
			game.play( game.turn , chosen , &mut chance , &mut events ).unwrap();
			is_whole( &game );
			assert_eq!( events.last().unwrap().shot , game.shot() );
			moves += 1;
			assert!( moves < 20_000_000 , "a game has an end" );
		}
		wins[ game.winner.unwrap() ] += 1;
	}
	println!( "{moves} moves, won by {wins:?}" );
	// Nobody has a better seat than the others by much. Everyone plays in the first two.
	assert!( wins[ 0 ].abs_diff( wins[ 1 ] ) < 500 , "{wins:?}" );
}

#[ test ]
fn a_computer_stops_at_a_person() {
	for seed in 0..500 {
		let ( mut chance , mut events ) = ( chance( seed ) , Vec::new() );
		let mut game = Game::new( &[ false , true , true , true ] , 0 , &mut chance , &mut events );
		game.run_computers( &mut chance , &mut events );
		is_whole( &game );
		assert!( game.phase == Phase::Over || game.turn == 0 );
	}
}
