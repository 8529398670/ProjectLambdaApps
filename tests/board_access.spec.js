// Who may change a shared board, and who may only look at it.
import { addCard , answering , cardsOf , expect , frameOf , newBoard , openBoard , run , shareBoard , test , titlesOf , together , trip , visit } from "./board.js";

test.use( { isAlone: "board access" } );

// Nothing that changes the board is there for somebody who may only look.
async function onlyLooks( frame ) {
	await expect( frame.locator( "#read-only" ) ).toBeVisible();
	await expect( frame.locator( ".list-add:visible, .list-sort:visible" ) ).toHaveCount( 0 );
	await expect( frame.locator( "#share-button:visible, #link-button:visible" ) ).toHaveCount( 0 );
	await expect( frame.locator( ".face-tick:not([disabled])" ) ).toHaveCount( 0 );
	await expect( frame.locator( "#lists host-list:not([disabled])" ) ).toHaveCount( 0 );
}

test( "a person who may read sees the board change, and has nothing to change it with" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { can: "read" , cards: [ "Tickets" ] } , async ( { mine , theirs , page } ) => {
		await onlyLooks( theirs );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Tickets" ] );
		await addCard( mine , "Money" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Tickets" , "Money" ] );
		await theirs.getByRole( "button" , { name: "Money" , exact: true } ).click();
		await expect( theirs.getByLabel( "Title" ) ).toHaveJSProperty( "readOnly" , true );
		await expect( theirs.getByLabel( "Note" ) ).toHaveJSProperty( "readOnly" , true );
		await expect( theirs.locator( "#panel-done" ) ).toBeDisabled();
		await expect( theirs.locator( "#panel-list" ) ).toBeDisabled();
		await expect( theirs.locator( "#panel-delete" ) ).toBeHidden();
		await expect( theirs.locator( "#panel-who" ) ).toContainText( "Made by Sam." );
		// A card is changed by the owner while it is open, and shows.
		await run( mine , () => host.docs.list( "cards" ).then( ( all ) => host.docs.set( "cards" , all.find( ( doc ) => doc.data.title === "Money" ).id , { title: "Cash" } ) ).then( () => "" ) );
		await expect( theirs.getByLabel( "Title" ) ).toHaveValue( "Cash" );
		await page.keyboard.press( "Escape" );
		// Her own boards stay hers to change.
		await expect( theirs.locator( "#board-button" ) ).toBeVisible();
	});
});

test( "a view link shows one board live, with nothing to change it" , async ( { owner , browser , host } ) => {
	const { frame: mine } = await openBoard( owner , [ { title: "Private" } ] );
	await newBoard( owner , mine , "Shown" );
	await addCard( mine , "Visible" );
	await shareBoard( owner , mine );
	await mine.locator( "#link-button" ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( mine.locator( "#link-address" ) ).toHaveValue( /^https?:\/\// );
	const address = await mine.locator( "#link-address" ).inputValue();
	await mine.locator( "#link-dialog [data-close]" ).first().click();
	await visit( browser , address , async ( page , frame ) => {
		await expect( frame.locator( "#board-name" ) ).toHaveText( "Shown" );
		await expect( titlesOf( frame ) ).toHaveText( [ "Visible" ] );
		await onlyLooks( frame );
		await expect( frame.locator( "#people-button:visible, #here:visible" ) ).toHaveCount( 0 );
		await frame.locator( "#board-button" ).click();
		// It is the one board of the link, and there is nothing to make, rename or delete.
		await expect( frame.getByRole( "menuitem" ) ).toHaveText( [ "Shown" ] );
		await page.keyboard.press( "Escape" );
		await addCard( mine , "Later" );
		await expect( titlesOf( frame ) ).toHaveText( [ "Visible" , "Later" ] );
		await frame.getByRole( "button" , { name: "Later" , exact: true } ).click();
		await expect( frame.locator( "#panel-who" ) ).toBeHidden();
		await expect( frame.getByLabel( "Title" ) ).toHaveJSProperty( "readOnly" , true );
		// The card of the owner that was changed shows, and a card that was deleted goes.
		await run( mine , () => host.docs.list( "cards" ).then( ( all ) => host.docs.delete( "cards" , all.find( ( doc ) => doc.data.title === "Visible" ).id ) ).then( () => "" ) );
		await expect( titlesOf( frame ) ).toHaveText( [ "Later" ] );
		// The private board is not in it.
		expect( Object.keys( await cardsOf( frame ) ) ).toEqual( [ "Later" ] );
	});
});

test( "the lambda sorts a shared board for a person who may change it, and only that board" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "pears" , "Apples" , "milk" ] , agreed: true } , async ( { mine , theirs } ) => {
		const sort = async ( frame , by ) => {
			await frame.getByRole( "button" , { name: "Sort To do" } ).click();
			await frame.getByRole( "menuitem" , { name: by } ).click();
		};
		await sort( theirs , "By title" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Apples" , "First of hers" , "milk" , "pears" ] );
		await expect( titlesOf( mine ) ).toHaveText( [ "Apples" , "First of hers" , "milk" , "pears" ] );
		// The first board has its own cards, and they were not touched.
		await mine.locator( "#board-button" ).click();
		await mine.getByRole( "menuitem" , { name: "Todo" , exact: true } ).click();
		await expect( titlesOf( mine ) ).toHaveText( [] );
		await addCard( mine , "zebra" );
		await addCard( mine , "ant" );
		await sort( mine , "By title" );
		await expect( titlesOf( mine ) ).toHaveText( [ "ant" , "zebra" ] );
		await mine.locator( "#board-button" ).click();
		await mine.getByRole( "menuitem" , { name: "Trip" } ).click();
		await expect( titlesOf( mine ) ).toHaveText( [ "Apples" , "First of hers" , "milk" , "pears" ] );
	});
});

test( "boards and sharing with the keyboard alone" , async ( { owner , browserName } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	const press = async ( ...keys ) => { for ( const key of keys ) await owner.keyboard.press( key ); };
	// A question of the host is answered with Tab to the button, and Enter. Safari on a Mac goes to
	// buttons only with Option, unless somebody set it otherwise.
	const next = browserName === "webkit" ? "Alt+Tab" : "Tab";
	const sayYes = async () => {
		await expect( owner.locator( "#ask-yes" ) ).toBeEnabled();
		for ( let step = 0; step < 4 && !await owner.locator( "#ask-yes" ).evaluate( ( one ) => one === document.activeElement ); step++ ) await press( next );
		await expect( owner.locator( "#ask-yes" ) ).toBeFocused();
		await press( "Enter" );
	};
	// The menu of boards: open, go to New board, say the name.
	await frame.locator( "#board-button" ).focus();
	await press( "Enter" );
	await expect( frame.getByRole( "menuitem" , { name: "Todo" , exact: true } ) ).toBeFocused();
	await press( "ArrowDown" );
	await expect( frame.getByRole( "menuitem" , { name: "New board" } ) ).toBeFocused();
	await press( "Enter" );
	await expect( owner.locator( "#ask-input" ) ).toBeFocused();
	await owner.keyboard.type( "Keys" );
	await expect( owner.locator( "#ask-yes" ) ).toBeEnabled();
	await press( "Enter" );
	await expect( frame.locator( "#board-name" ) ).toHaveText( "Keys" );
	// Back to the first one, and out of the menu with Escape, with the focus back on its button.
	await frame.locator( "#board-button" ).focus();
	await press( "Enter" , "Escape" );
	await expect( frame.getByRole( "menuitem" ).first() ).toBeHidden();
	await expect( frame.locator( "#board-button" ) ).toBeFocused();
	await press( "Enter" , "ArrowUp" , "ArrowUp" );
	const first = frame.getByRole( "menuitem" , { name: "Todo" , exact: true } );
	await first.focus();
	await press( "Enter" );
	await expect( frame.locator( "#board-name" ) ).toHaveText( "Todo" );
	await expect( titlesOf( frame ) ).toHaveText( [ "Milk" ] );
	// Share: the button, the question, and the answer, all with keys.
	await frame.locator( "#share-button" ).focus();
	await press( "Enter" );
	await expect( owner.locator( "#ask-text" ) ).toContainText( "Share the board Todo?" );
	await sayYes();
	await expect( frame.locator( "#link-button" ) ).toBeVisible();
	await frame.locator( "#link-button" ).focus();
	await press( "Enter" );
	await expect( owner.locator( "#ask[open]" ) ).toBeVisible();
	await sayYes();
	await expect( frame.locator( "#link-address" ) ).toHaveValue( /^https?:\/\// );
	await press( "Escape" );
	await expect( frame.locator( "#link-dialog" ) ).toBeHidden();
	await expect( frame.locator( "#link-button" ) ).toBeFocused();
});
