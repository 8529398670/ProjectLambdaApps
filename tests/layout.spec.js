// The layout of every screen at the sizes of phones, a tablet and a computer. Each test also
// leaves a picture of every screen in test-results/.
import { checkOf , LONG , openBoard , SIZES , test } from "./board.js";

const BOARD = { also: ".face" , column: ".list" , scrolls: ".list-cards" , menu: ".list-sort-menu" };

for ( const [ name , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( `on ${name}` , () => {
		test.use( { viewport , hasTouch: touch , isMobile: ( { browserName } , use ) => use( touch && browserName !== "firefox" ) } );

		test( "every screen fits" , async ( { owner } , info ) => {
			const check = checkOf( owner , info , touch , BOARD );
			const cards = Array.from( { length: 15 } , ( _ , at ) => ( { title: at === 1 ? LONG : `Card ${at + 1}, with a title that takes more than one line` , done: at === 2 } ) );
			const { frame } = await openBoard( owner , cards );
			await frame.locator( ".face" ).first().waitFor();
			await check( "board" );
			await frame.locator( ".list-sort summary" ).first().click();
			await check( "sort-menu" );
			await frame.locator( ".list-sort summary" ).first().click();
			await frame.locator( "#search-field" ).fill( "title" );
			await frame.locator( "#search-empty" ).waitFor();
			await check( "search" );
			await frame.locator( "#search-empty" ).click();
			await frame.locator( ".list" ).last().evaluate( ( list ) => list.scrollIntoView() );
			await check( "last-list" );
			await frame.locator( ".list" ).first().evaluate( ( list ) => list.scrollIntoView() );
			await frame.locator( ".face-title" ).first().click();
			await frame.locator( "#panel" ).waitFor();
			await check( "panel" );
			await frame.locator( "#panel-delete" ).click();
			await check( "panel-delete" );
		} );
	} );
}
