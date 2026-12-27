// The layout of every screen at the sizes of phones, a tablet and a computer. Each test also
// leaves a picture of every screen in test-results/.
import { checkOf , expect , frameOf , LONG , mendCalls , openBoard , refuseCalls , SIZES , test } from "./board.js";

const BOARD = { also: ".face" , column: ".list" , scrolls: ".list-cards, [role=menu]" , menu: "[role=menu]" };

for ( const [ name , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( `on ${name}` , () => {
		test.use( { viewport , hasTouch: touch , isMobile: ( { browserName } , use ) => use( touch && browserName !== "firefox" ) } );

		test( "every screen fits" , async ( { owner } , info ) => {
			const check = checkOf( owner , info , touch , BOARD );
			const cards = Array.from( { length: 15 } , ( _ , at ) => ( { title: at === 1 ? LONG : `Card ${at + 1}, with a title that takes more than one line` , done: at === 2 } ) );
			const { frame } = await openBoard( owner , cards );
			await frame.locator( ".face" ).first().waitFor();
			await check( "board" );
			await frame.locator( ".list-sort > button" ).first().click();
			await check( "sort-menu" );
			await owner.keyboard.press( "Escape" );
			await frame.locator( ".host-list-move" ).nth( 1 ).click();
			await check( "move-menu" );
			await owner.keyboard.press( "Escape" );
			await frame.locator( "#search-field" ).fill( "title" );
			await frame.locator( "#search-empty" ).waitFor();
			await check( "search" );
			await frame.locator( "#search-empty" ).click();
			await frame.locator( ".list" ).last().evaluate( ( list ) => list.scrollIntoView() );
			await check( "last-list" );
			await frame.locator( ".list" ).first().evaluate( ( list ) => list.scrollIntoView() );
			await frame.locator( ".face-title" ).first().click();
			await frame.locator( "#panel > dialog" ).waitFor();
			await check( "panel" );
			await frame.locator( "#panel-delete" ).click();
			await frame.locator( ".host-message" ).waitFor();
			await check( "deleted" );
		} );
	} );
}

// The states that only appear when something goes wrong or is very long, at the sizes that the
// app is meant for, with what the finger has to reach.
for ( const [ name , viewport ] of Object.entries( { phone: { width: 360 , height: 640 } , "phone on its side": { width: 640 , height: 360 } , computer: { width: 1280 , height: 800 } } ) ) {
	test.describe( `at ${name}` , () => {
		test.use( { viewport , hasTouch: viewport.width < 1000 , isMobile: ( { browserName } , use ) => use( viewport.width < 1000 && browserName !== "firefox" ) } );

		test( "a long title, a card that is not saved, and a note that is not saved fit" , async ( { owner } , info ) => {
			const check = checkOf( owner , info , viewport.width < 1000 , BOARD );
			const { frame , ids } = await openBoard( owner , [ { title: "word ".repeat( 600 ) } , { title: "x".repeat( 3000 ) } , { title: "Milk" } ] );
			await frame.locator( ".face" ).first().waitFor();
			await refuseCalls( owner , "^docs\\.(put|batch)$" );
			const field = frame.locator( ".list-add input" ).first();
			await field.fill( "Bread" );
			await field.press( "Enter" );
			await frame.locator( ".face-retry:not([hidden])" ).waitFor();
			await check( "board" );
			for ( const target of [ ".face-tick" , ".face .host-list-move" , ".face-retry:not([hidden])" ] ) {
				const box = await frame.locator( target ).first().boundingBox();
				expect( Math.min( box.width , box.height ) , target ).toBeGreaterThanOrEqual( 44 );
			}
			await owner.goto( `/todo/card/${ids[ 2 ]}` );
			const again = await frameOf( owner );
			await again.locator( "#panel-note" ).fill( "A note" );
			await again.locator( "#panel-note-field .host-field-error" ).waitFor();
			await check( "note-not-saved" );
			await mendCalls( owner );
		} );
	} );
}
