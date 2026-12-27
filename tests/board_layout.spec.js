// The layout of the screens that come with boards and with other people, at the five sizes, in every
// theme that the check goes through, and in both views of the page. Each leaves a picture in test-results/.
import { checkOf , expect , LONG , SIZES , test , trip } from "./board.js";

test.use( { isAlone: "board layout" } );

const BOARD = { also: ".face" , column: ".list" , scrolls: ".list-cards, [role=menu]" , menu: "[role=menu]" };

for ( const [ name , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( `on ${name}` , () => {
		test.use( { viewport , hasTouch: touch , isMobile: ( { browserName } , use ) => use( touch && browserName !== "firefox" ) } );

		test( "the screens of boards, of sharing and of a board that is only looked at fit" , async ( { owner , browser , host } , info ) => {
			const options = { viewport , hasTouch: touch , isMobile: touch && browser.browserType().name() !== "firefox" };
			const check = checkOf( owner , info , touch , BOARD );
			const cards = [ LONG , "Milk, with a title that takes more than one line" , "Bread" ];
			await trip( { owner , browser , host } , { cards , agreed: true } , async ( { mine } ) => {
				await mine.locator( ".face" ).first().waitFor();
				// A shared board, with the one who is there.
				await expect( mine.locator( "#here .host-face" ) ).toHaveCount( 1 );
				await check( "shared-board" );
				await mine.locator( "#board-button" ).click();
				await check( "board-menu" );
				await owner.keyboard.press( "Escape" );
				await mine.getByRole( "button" , { name: "Milk, with a title that takes more than one line" , exact: true } ).click();
				await mine.locator( "#panel-who" ).waitFor();
				await check( "panel-who" );
				await owner.keyboard.press( "Escape" );
				// The link.
				await mine.locator( "#link-button" ).click();
				await owner.locator( "#ask-yes" ).click();
				await mine.locator( "#link-dialog" ).waitFor();
				await check( "view-link" );
				await owner.keyboard.press( "Escape" );
			} , options );
		});

		test( "a board that is only looked at fits" , async ( { owner , browser , host } , info ) => {
			const options = { viewport , hasTouch: touch , isMobile: touch && browser.browserType().name() !== "firefox" };
			await trip( { owner , browser , host } , { can: "read" , cards: [ LONG , "Milk" ] } , async ( { theirs , page } ) => {
				const check = checkOf( page , info , touch , BOARD );
				await theirs.locator( ".face" ).first().waitFor();
				await expect( theirs.locator( "#read-only" ) ).toBeVisible();
				await check( "read-only" );
				await theirs.getByRole( "button" , { name: "Milk" , exact: true } ).click();
				await theirs.locator( "#panel-who" ).waitFor();
				await check( "read-only-panel" );
			} , options );
		});
	});
}
