// How long the board takes with 500 cards: opening it, ticking a card off and moving a card, with
// each request of the host taking 60 ms longer. It prints the middle of 7 rounds in milliseconds, to be
// compared with what the version before boards gives on the same machine. It checks only that
// everything works, because what a machine gives is its own.
import { expect , frameOf , test } from "./board.js";

test.use( { isAlone: "board speed" } );

const [ CARDS , DELAY , TIMES ] = [ 500 , 60 , 7 ];
const WORDS = "milk bread letter garden window bicycle paint ticket doctor birthday lamp report train kitchen blanket".split( " " );
const middle = ( times ) => times.toSorted( ( a , b ) => a - b )[ Math.floor( times.length / 2 ) ];

test( `${CARDS} cards open, tick off and move quickly` , async ( { owner , host } ) => {
	test.setTimeout( 180_000 );
	await owner.goto( "/todo" );
	const first = await frameOf( owner );
	await first.evaluate( async ( [ count , words ] ) => {
		for ( const { id } of await host.docs.list( "cards" ) ) await host.docs.delete( "cards" , id );
		const changes = Array.from( { length: count } , ( _ , at ) => ( {
			verb: "docs.create",
			input: { collection: "cards" , data: { title: `Card ${at + 1}: ${words[ at % 15 ]} and ${words[ at * 7 % 13 ]}` , note: `A few words about ${words[ at * 11 % 15 ]}, which take a line or two.` , list: [ "todo" , "doing" , "done" ][ at % 3 ] , done: at % 5 === 0 , order: ( at + 1 ) * 1024 } },
		}));
		for ( let at = 0; at < changes.length; at += 100 ) await host.docs.batch( changes.slice( at , at + 100 ) );
	} , [ CARDS , WORDS ] );
	host.tunnel.delay = DELAY;
	await owner.context().addInitScript( ( count ) => {
		const look = () => {
			if ( document.querySelectorAll( "[data-card]" ).length < count ) return requestAnimationFrame( look );
			requestAnimationFrame( () => { window.drawnAt = Date.now(); } );
		};
		look();
	} , CARDS );
	const times = { opening: [] , "opening again": [] , ticking: [] , moving: [] };
	for ( let round = 0; round < TIMES; round++ ) {
		for ( const name of [ "opening" , "opening again" ] ) {
			await owner.goto( "about:blank" );
			const start = Date.now();
			await owner.goto( "/todo" , { waitUntil: "commit" } );
			await owner.frameLocator( "#frame-place iframe" ).locator( ".face" ).nth( CARDS - 1 ).waitFor( { state: "attached" } );
			const frame = await frameOf( owner );
			await frame.waitForFunction( () => window.drawnAt );
			times[ name ].push( await frame.evaluate( () => window.drawnAt ) - start );
			await owner.waitForTimeout( 500 );
		}
		const frame = await frameOf( owner );
		times.ticking.push( await frame.evaluate( async () => {
			const face = document.querySelectorAll( "[data-card]" )[ 3 ];
			const button = () => document.querySelector( `[data-card="${face.dataset.card}"] .face-tick` );
			const before = button().getAttribute( "aria-pressed" );
			const start = performance.now();
			button().click();
			while ( button()?.getAttribute( "aria-pressed" ) === before ) await new Promise( requestAnimationFrame );
			return performance.now() - start;
		}));
		await owner.waitForTimeout( 500 );
		const [ from , to ] = [ 0 , 1 ].map( ( at ) => frame.locator( ".list-cards" ).nth( at ) );
		const handle = await from.locator( ".face-title" ).first().boundingBox();
		const target = await to.locator( "[data-card]" ).nth( 1 ).boundingBox();
		await frame.evaluate( () => {
			const card = document.querySelector( ".list-cards [data-card]" ).dataset.card;
			window.moved = new Promise( ( resolve ) => {
				addEventListener( "pointerup" , async () => {
					const start = performance.now();
					const isThere = () => document.querySelectorAll( ".list-cards" )[ 1 ].querySelector( `[data-card="${card}"]` ) && !document.querySelector( ".host-list-picture, .sortable-fallback, .sortable-drag" );
					do await new Promise( requestAnimationFrame ); while ( !isThere() );
					resolve( performance.now() - start );
				} , { capture: true , once: true } );
			});
		});
		const start = { x: handle.x + Math.min( handle.width / 2 , 40 ) , y: handle.y + handle.height / 2 };
		const end = { x: target.x + target.width / 2 , y: target.y + target.height * 0.7 };
		await owner.mouse.move( start.x , start.y );
		await owner.mouse.down();
		for ( let step = 1; step <= 15; step++ ) {
			await owner.mouse.move( start.x + ( end.x - start.x ) * step / 15 , start.y + ( end.y - start.y ) * step / 15 );
			await owner.waitForTimeout( 15 );
		}
		await owner.waitForTimeout( 200 );
		await owner.mouse.up();
		times.moving.push( await frame.evaluate( () => window.moved ) );
		await owner.waitForTimeout( 500 );
	}
	host.tunnel.delay = 0;
	for ( const [ name , list ] of Object.entries( times ) ) console.log( `SPEED ${name.padEnd( 14 )} ${String( Math.round( middle( list ) ) ).padStart( 5 )} ms  (${Math.round( Math.min( ...list ) )} to ${Math.round( Math.max( ...list ) )})` );
	expect( times.opening ).toHaveLength( TIMES );
});
