// Uno, with several people in browsers of their own. The host can read the docs of this app, because
// the lambda has to.
import { begin , call , callsOf , checkOf , comeBack , dealt , expect , finish , fits , goAway , LONG , moveOf , openUno , ready , run , see , SIZES , test , undoing , withPeople } from "./uno.js";

const isNumber = ( card ) => /^[RYGB]\d$/.test( card );
// canPut says whether the one who began is next, and has a card with a number that fits.
const canPut = ( { now , seat , hand } ) => now.turn === seat && hand.cards.some( ( card ) => isNumber( card ) && fits( card , now , hand.cards ) );
const numberOf = ( { now , hand } ) => hand.cards.find( ( card ) => isNumber( card ) && fits( card , now , hand.cards ) );
const cards = ( frame ) => frame.locator( "#hand button" );

test( "a game goes from the form to the end of a round" , async ( { owner , browser , host } ) => {
	test.slow();
	await withPeople( { owner , browser , host } , [ "Bea" ] , async ( all ) => {
		const [ sam , bea ] = all;
		await sam.frame.getByRole( "button" , { name: "New game" } ).click();
		await sam.frame.getByLabel( "Computer players" ).selectOption( "0" );
		await sam.frame.getByRole( "button" , { name: "Deal the cards" } ).click();
		await expect( sam.frame.locator( "#new-problem" ) ).toBeVisible();
		await sam.frame.getByLabel( "Who plays with you" ).fill( "Bea" );
		await sam.frame.locator( ".host-people-one" , { hasText: "Bea" } ).first().click();
		await sam.frame.getByLabel( "Computer players" ).selectOption( "2" );
		await sam.frame.getByLabel( "The game goes to" ).selectOption( "0" );
		await sam.frame.getByRole( "button" , { name: "Deal the cards" } ).click();
		await expect( sam.frame.locator( ".seat" ) ).toHaveCount( 3 );
		await expect( cards( sam.frame ).first() ).toBeVisible();
		// The other one has it in the list, without doing anything, and was told.
		await bea.frame.locator( ".row-button" , { hasText: "Sam" } ).click();
		await expect( bea.frame.locator( "#table" ) ).toBeVisible();
		await expect( bea.frame.locator( ".seat-name" , { hasText: "Sam" } ) ).toBeVisible();
		const table = await sam.frame.evaluate( () => host.view.split( "/" ).at( -1 ) );
		// Each makes some moves on the screen.
		let made = 0;
		await expect.poll( async () => {
			for ( const { frame } of all ) {
				made += await frame.evaluate( () => {
					const press = ( selector ) => { const one = document.querySelector( selector ); one?.click(); return one ? 1 : 0; };
					if ( !document.getElementById( "picker" ).hidden ) return press( '#picker-colors [data-color="G"]' );
					return press( "#keep:not( [hidden] )" ) || press( "#hand .is-good" ) || press( "#deck:not( :disabled )" );
				});
			}
			return made;
		} , { timeout: 60_000 , intervals: [ 100 ] } ).toBeGreaterThan( 7 );
		const end = await finish( all , table );
		expect( end.phase ).toBe( "over" );
		expect( end.players[ end.winner ].cards ).toBe( 0 );
		await expect( sam.frame.locator( "#again" ) ).toBeVisible( { timeout: 60_000 } );
		await expect( sam.frame.locator( "#status" ) ).toContainText( /wins? the round/ );
		await sam.frame.locator( "#again" ).click();
		await expect.poll( () => sam.frame.evaluate( () => host.view ) ).not.toContain( table );
		await expect( sam.frame.locator( ".seat" ) ).toHaveCount( 3 );
	});
});

test( "nobody gets around the rules" , async ( { owner , browser , host } ) => {
	test.slow();
	await withPeople( { owner , browser , host } , [ "Cleo" ] , async ( [ sam , cleo ] ) => {
		const { table , seen } = await dealt( sam.frame , [ cleo.id ] , canPut );
		const other = await see( cleo.frame , table );
		// The cards of others and of the deck are nowhere.
		const [ hands , own ] = await run( cleo.frame , async () => {
			const tables = await host.docs.list( "tables" );
			const mine = tables.map( ( { id , data } ) => `${id}.${data.players.findIndex( ( { account } ) => account === host.me.id )}` );
			return [ ( await host.docs.list( "hands" ) ).map( ( { id } ) => id ).sort() , mine.sort() ];
		});
		expect( hands ).toEqual( own );
		for ( const id of [ table , `${table}.${seen.seat}` ] ) expect( await run( cleo.frame , ( id ) => host.docs.get( "hands" , id ) , id ) ).toBe( "not_found" );
		const { seat: _ , hand: __ , ...shown } = other;
		expect( Object.keys( shown ).sort() ).toEqual( [ "events" , "maker" , "now" , "phase" , "players" , "points" , "round" , "target" , "version" , "winner" ] );
		expect( JSON.stringify( shown ) ).not.toMatch( /"(hand|deck)":\s*\[/ );
		// Nobody writes but the lambda.
		for ( const [ collection , id ] of [ [ "tables" , table ] , [ "hands" , `${table}.${other.seat}` ] ] ) {
			expect( typeof await run( cleo.frame , ( collection , id ) => host.docs.set( collection , id , { version: 9 } ) , collection , id ) ).toBe( "string" );
			expect( typeof await run( cleo.frame , ( collection , id ) => host.docs.delete( collection , id ) , collection , id ) ).toBe( "string" );
		}
		expect( typeof await run( cleo.frame , () => host.docs.create( "tables" , {} ) ) ).toBe( "string" );
		// Not before it is their turn, not a card that they do not have, and not one that does not fit.
		const { version } = seen;
		expect( await call( cleo.frame , { action: "play" , table , version , card: other.hand.cards[ 0 ] , color: "R" } ) ).toBe( "not_your_turn" );
		expect( await call( cleo.frame , { action: "draw" , table } ) ).toBe( "not_your_turn" );
		const held = new Set( seen.hand.cards );
		const missing = [ ..."RYGB" ].flatMap( ( color ) => [ ..."0123456789" ].map( ( sign ) => color + sign ) ).find( ( card ) => !held.has( card ) );
		expect( await call( sam.frame , { action: "play" , table , version , card: missing } ) ).toBe( "not_your_card" );
		const wrong = seen.hand.cards.find( ( card ) => !fits( card , seen.now , seen.hand.cards ) );
		if ( wrong ) expect( await call( sam.frame , { action: "play" , table , version , card: wrong , color: "R" } ) ).toBe( "does_not_fit" );
		expect( await call( sam.frame , { action: "keep" , table , version } ) ).toBe( "not_now" );
		// Twice at once counts once.
		const move = { action: "play" , table , version , card: numberOf( seen ) };
		const both = await Promise.all( [ call( sam.frame , move ) , call( sam.frame , move ) ] );
		expect( both.filter( ( one ) => one === "moved_on" ) ).toHaveLength( 1 );
		expect( ( await see( sam.frame , table ) ).hand.cards ).toHaveLength( 6 );
		// A game of others is not there.
		const foreign = await begin( sam.frame , [ "computer" ] );
		expect( await run( cleo.frame , ( id ) => host.docs.get( "tables" , id ) , foreign ) ).toBe( "not_found" );
		for ( const action of [ "draw" , "leave" ] ) expect( await call( cleo.frame , { action , table: foreign } ) ).toBe( "not_found" );
		// Nor can somebody sit there twice, or alone.
		for ( const players of [ [ sam.id ] , [ cleo.id , cleo.id ] ] ) expect( await call( sam.frame , { action: "new" , players } ) ).toBe( "bad_players" );
	});
});

test( "a card is dragged, and the others see that and nothing more" , async ( { owner , browser , host } ) => {
	test.slow();
	await withPeople( { owner , browser , host } , [ "Dora" ] , async ( [ sam , dora ] ) => {
		const { table , seen } = await dealt( sam.frame , [ dora.id ] , canPut );
		sam.frame = await openUno( sam.page , host , `/table/${table}` );
		dora.frame = await openUno( dora.page , host , `/table/${table}` );
		await expect( dora.frame.locator( "#status" ) ).toContainText( "Sam is next" );
		const card = numberOf( seen );
		await dora.frame.evaluate( () => {
			window.ghosts = [];
			new MutationObserver( () => {
				const ghost = document.querySelector( ".is-ghost" );
				if ( ghost ) window.ghosts.push( ghost.innerHTML + ghost.style.transform );
			}).observe( document.getElementById( "air" ) , { childList: true , subtree: true , attributes: true } );
			const before = document.getElementById( "pile" ).dataset.card;
			new MutationObserver( () => { if ( document.getElementById( "pile" ).dataset.card !== before ) window.cameAt ??= Date.now(); } ).observe( document.getElementById( "pile" ) , { attributes: true } );
		});
		const calls = await callsOf( sam.page );
		const from = await sam.frame.locator( `#hand [data-card="${card}"]` ).first().boundingBox();
		const to = await sam.frame.locator( "#pile" ).boundingBox();
		// Each card but the last is covered on its right.
		const [ x , y ] = [ from.x + 12 , from.y + from.height / 2 ];
		const { mouse } = sam.page;
		await mouse.move( x , y );
		await mouse.down();
		for ( let step = 1; step <= 10; step++ ) {
			await mouse.move( x + ( to.x + to.width / 2 - x ) * step / 10 , y + ( to.y + to.height / 2 - y ) * step / 10 );
			await sam.page.waitForTimeout( 40 );
		}
		await expect( dora.frame.locator( ".is-ghost" ) ).toBeVisible();
		const ghosts = await dora.frame.evaluate( () => window.ghosts );
		expect( new Set( ghosts ).size ).toBeGreaterThan( 3 );
		expect( ghosts.filter( ( one ) => !one.includes( "#card-back" ) ) ).toEqual( [] );
		expect( calls.filter( ( { verb } ) => /call|docs\.(set|replace|create|batch)/.test( verb ) ) ).toEqual( [] );
		const start = Date.now();
		await mouse.up();
		await expect.poll( () => dora.frame.evaluate( () => window.cameAt ?? 0 ) ).toBeGreaterThan( 0 );
		const took = await dora.frame.evaluate( () => window.cameAt ) - start;
		console.log( `a card was on the other screen after ${took} ms` );
		expect( took ).toBeLessThan( 300 );
		await expect( dora.frame.locator( "#pile" ) ).toHaveAttribute( "data-card" , card );
		await expect( dora.frame.locator( ".is-ghost" ) ).toHaveCount( 0 );
		await expect( cards( sam.frame ) ).toHaveCount( 6 );
		// A card that is let go somewhere else stays in the hand.
		const mine = await see( dora.frame , table );
		if ( mine.now.turn === mine.seat && moveOf( mine ).action === "play" ) {
			const box = await dora.frame.locator( "#hand .is-good" ).first().boundingBox();
			await dora.page.mouse.move( box.x + 12 , box.y + 20 );
			await dora.page.mouse.down();
			await dora.page.mouse.move( box.x + 60 , box.y + 40 , { steps: 4 } );
			await dora.page.mouse.up();
			await dora.page.waitForTimeout( 500 );
			expect( ( await see( dora.frame , table ) ).version ).toBe( mine.version );
		}
	});
});

test( "a card is taken back until somebody goes on" , async ( { owner , browser , host } ) => {
	test.slow();
	await withPeople( { owner , browser , host } , [ "Ella" ] , async ( [ sam , ella ] ) => {
		const { table , seen } = await dealt( sam.frame , [ ella.id ] , canPut );
		sam.frame = await openUno( sam.page , host , `/table/${table}` );
		const card = numberOf( seen );
		const sorted = ( { hand } ) => [ ...hand.cards ].sort();
		await sam.frame.locator( `#hand [data-card="${card}"]` ).first().click( { position: { x: 12 , y: 30 } } );
		await expect( cards( sam.frame ) ).toHaveCount( 6 );
		await expect.poll( async () => ( await see( ella.frame , table ) ).now.top ).toBe( card );
		await undoing( sam.page );
		const back = await see( ella.frame , table );
		expect( back.now ).toEqual( seen.now );
		sam.frame = await openUno( sam.page , host , `/table/${table}` );
		await expect( cards( sam.frame ) ).toHaveCount( 7 );
		expect( sorted( await see( sam.frame , table ) ) ).toEqual( sorted( seen ) );
		await undoing( sam.page , "redo" );
		expect( ( await see( ella.frame , table ) ).now.top ).toBe( card );
		// Now the other one goes on.
		const { version } = await see( ella.frame , table );
		expect( await call( ella.frame , { table , ...moveOf( await see( ella.frame , table ) ) } ) ).toMatchObject( { table } );
		await undoing( sam.page );
		const after = await see( ella.frame , table );
		expect( after.version ).toBe( version + 1 );
		expect( after.players[ seen.seat ].cards ).toBe( after.now.counts[ seen.seat ] );
	});
});

test( "four people play, one goes away and one leaves" , async ( { owner , browser , host } ) => {
	test.slow();
	await withPeople( { owner , browser , host } , [ "Fay" , "Gina" , "Hope" ] , async ( all ) => {
		const [ sam , fay , , hope ] = all;
		const table = await begin( sam.frame , all.slice( 1 ).map( ( { id } ) => id ) );
		for ( const one of all ) {
			one.frame = await openUno( one.page , host , `/table/${table}` );
			await expect( one.frame.locator( ".seat" ) ).toHaveCount( 3 );
		}
		await goAway( fay.page );
		await expect( fay.frame.locator( "#status" ) ).toContainText( "no connection" );
		// The others go on until it is the turn of the one who is away.
		for ( let moves = 0; moves < 40; moves++ ) {
			const seen = await see( sam.frame , table );
			const whose = all.find( ( { id } ) => id === seen.players[ seen.now.turn ].account );
			if ( whose === fay && moves > 0 ) break;
			if ( whose === fay ) break;
			await call( whose.frame , { table , ...moveOf( await see( whose.frame , table ) ) } );
		}
		const before = await see( sam.frame , table );
		await comeBack( fay.page );
		await expect( fay.frame.locator( "#pile" ) ).toHaveAttribute( "data-card" , before.now.top , { timeout: 30_000 } );
		await expect.poll( () => fay.frame.evaluate( () => document.querySelectorAll( "#hand .is-good, #deck:not( :disabled )" ).length ) , { timeout: 30_000 } ).toBeGreaterThan( 0 );
		// The computer goes on for the one who leaves, and they see the game no more.
		await hope.frame.locator( "#table-leave" ).click();
		await hope.page.locator( "#ask" ).getByRole( "button" , { name: "Leave" , exact: true } ).click();
		await expect( hope.frame.locator( "#list-empty" ) ).toBeVisible();
		expect( await run( hope.frame , ( id ) => host.docs.get( "tables" , id ) , table ) ).toBe( "not_found" );
		await expect( sam.frame.locator( ".seat-name" , { hasText: "Computer 1" } ) ).toBeVisible();
		const end = await finish( all.filter( ( one ) => one !== hope ) , table );
		expect( end.phase ).toBe( "over" );
		await expect( fay.frame.locator( "#again" ) ).toBeVisible( { timeout: 60_000 } );
	});
});

test( "the keyboard is enough" , async ( { owner , host } ) => {
	await owner.goto( `${host.address}/uno` );
	await ready( owner );
	let frame = await openUno( owner , host );
	const { table } = await dealt( frame , [ "computer" ] , canPut );
	frame = await openUno( owner , host , `/table/${table}` );
	await frame.locator( "#hand .is-good" ).first().waitFor();
	await frame.locator( "#table-leave" ).focus();
	const focused = () => frame.evaluate( () => document.activeElement.className );
	for ( let presses = 0; presses < 12 && !( await focused() ).includes( "playing" ); presses++ ) await owner.keyboard.press( "Tab" );
	for ( let presses = 0; presses < 12 && !( await frame.evaluate( () => document.activeElement.matches( ".is-good:not( [data-card='W'] , [data-card='F'] )" ) ) ); presses++ ) await owner.keyboard.press( "ArrowRight" );
	const { version } = await see( frame , table );
	await owner.keyboard.press( "Enter" );
	await expect.poll( async () => ( await see( frame , table ) ).version ).toBe( version + 1 );
	expect( await focused() ).toContain( "playing" );
});

test( "the last person who leaves takes the game along" , async ( { owner , host } ) => {
	await owner.goto( `${host.address}/uno` );
	await ready( owner );
	const frame = await openUno( owner , host );
	const table = await begin( frame , [ "computer" , "computer" ] );
	expect( await call( frame , { action: "leave" , table } ) ).toEqual( { table } );
	expect( await run( frame , ( id ) => host.docs.get( "tables" , id ) , table ) ).toBe( "not_found" );
	expect( await run( frame , ( id ) => host.docs.list( "hands" ).then( ( all ) => all.filter( ( one ) => one.id.startsWith( id ) ).length ) , table ) ).toBe( 0 );
});

for ( const [ name , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( `on ${name}` , () => {
		test.use( { viewport , hasTouch: touch , isMobile: touch } );

		test( "every view fits" , async ( { owner , host , browser } , info ) => {
			test.slow();
			await withPeople( { owner , browser , host } , [ LONG ] , async ( [ sam , other ] ) => {
				const check = checkOf( owner , info , touch , { also: ".seat, .playing, #pile, #color" } );
				await sam.frame.locator( "#list-new" ).click();
				await sam.frame.locator( "#new-start" ).waitFor();
				await check( "form" );
				const isLong = ( seen ) => seen.now.turn === seen.seat && seen.hand.cards.includes( "W" );
				const { table } = await dealt( sam.frame , [ other.id , "computer" , "computer" ] , isLong );
				sam.frame = await openUno( owner , host );
				await sam.frame.locator( ".row-button" ).first().waitFor();
				await check( "list" );
				sam.frame = await openUno( owner , host , `/table/${table}` );
				await sam.frame.locator( "#hand .is-good" ).first().waitFor();
				await check( "table" );
				await sam.frame.locator( '#hand [data-card="W"]' ).first().click( { position: { x: 12 , y: 30 } } );
				await sam.frame.locator( "#picker" ).waitFor();
				await sam.page.waitForTimeout( 300 );
				await check( "picker" );
			});
		});
	});
}
