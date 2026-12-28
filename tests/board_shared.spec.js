// Boards, and boards with other people. This file has a host of its own, because a board that is
// shared stays shared.
import { accessOf , idOfBoard , trip , accountOf , addCard , answering , cardsOf , comeBack , drag , expect , frameOf , goAway , groupOf , isSent , mendCalls , newBoard , openBoard , openFor , refuseCalls , run , shareBoard , switchTo , test , titlesOf , together , visit } from "./board.js";

test.use( { isAlone: "board shared" } );


test( "boards are made, shown by their address, renamed and deleted, and do not show each other's cards" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } ] );
	await expect( frame.locator( "#board-name" ) ).toHaveText( "Todo" );
	// With one board there is nothing to delete, and nothing about people.
	await frame.locator( "#board-button" ).click();
	await expect( frame.getByRole( "menuitem" ) ).toHaveText( [ "Todo" , "New board" , "Rename board" ] );
	await owner.keyboard.press( "Escape" );
	await expect( frame.locator( "#people-button:visible, #link-button:visible" ) ).toHaveCount( 0 );
	await expect( frame.locator( "#share-button" ) ).toBeVisible();

	await newBoard( owner , frame , "Garden" );
	await expect( owner ).toHaveURL( /\/todo\/board\/[0-9a-f]{24}$/ );
	await expect( titlesOf( frame ) ).toHaveText( [] );
	await addCard( frame , "Seeds" );
	await addCard( frame , "Spade" , "Doing" );
	await expect( titlesOf( frame ) ).toHaveText( [ "Seeds" ] );
	await expect( titlesOf( frame , "doing" ) ).toHaveText( [ "Spade" ] );

	// The first board is the address of the page, and Back goes to the board before.
	await switchTo( frame , "Todo" );
	await expect( owner ).toHaveURL( "/todo" );
	await expect( titlesOf( frame ) ).toHaveText( [ "Milk" , "Bread" ] );
	await expect( titlesOf( frame , "doing" ) ).toHaveText( [] );
	await owner.goBack();
	await expect( frame.locator( "#board-name" ) ).toHaveText( "Garden" );
	await expect( titlesOf( frame ) ).toHaveText( [ "Seeds" ] );

	// The cards say which board they are on, and those of the first one say nothing.
	const cards = await cardsOf( frame );
	expect( cards.Seeds.board ).toMatch( /^[0-9a-f]{24}$/ );
	expect( cards.Milk ).toEqual( { title: "Milk" , note: "" , list: "todo" , done: false , order: 1024 } );

	// A reload shows the board of the address, and a card of another board opens its board.
	await owner.reload();
	let again = await frameOf( owner );
	await expect( again.locator( "#board-name" ) ).toHaveText( "Garden" );
	await expect( titlesOf( again ) ).toHaveText( [ "Seeds" ] );
	const milk = await again.evaluate( async () => ( await host.docs.list( "cards" ) ).find( ( doc ) => doc.data.title === "Milk" ).id );
	await owner.goto( `/todo/card/${milk}` );
	again = await frameOf( owner );
	await expect( again.locator( "#board-name" ) ).toHaveText( "Todo" );
	await expect( again.getByLabel( "Title" ) ).toHaveValue( "Milk" );
	await owner.keyboard.press( "Escape" );
	await expect( owner ).toHaveURL( "/todo" );

	// Rename, and a board that is not there.
	await again.locator( "#board-button" ).click();
	await again.getByRole( "menuitem" , { name: "Rename board" } ).click();
	await owner.locator( "#ask-input" ).fill( "Home" );
	await owner.locator( "#ask-yes" ).click();
	await expect( again.locator( "#board-name" ) ).toHaveText( "Home" );
	await owner.goto( "/todo/board/none" );
	const missing = await frameOf( owner );
	await expect( missing.getByText( "This board is not here any more." ) ).toBeVisible();
	await missing.getByRole( "button" , { name: "Show the first board" } ).click();
	await expect( missing.locator( "#board-name" ) ).toHaveText( "Home" );
	await expect( titlesOf( missing ) ).toHaveText( [ "Milk" , "Bread" ] );

	// Delete the other board with its cards, and take that back.
	await switchTo( missing , "Garden" );
	await missing.locator( "#board-button" ).click();
	await missing.getByRole( "menuitem" , { name: "Delete board" } ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( missing.locator( "#board-name" ) ).toHaveText( "Home" );
	await expect( owner ).toHaveURL( "/todo" );
	await expect.poll( async () => Object.keys( await cardsOf( missing ) ).sort() ).toEqual( [ "Bread" , "Milk" ] );
	await missing.locator( ".host-message" ).getByRole( "button" , { name: "Undo" } ).click();
	await expect.poll( async () => Object.keys( await cardsOf( missing ) ).sort() ).toEqual( [ "Bread" , "Milk" , "Seeds" , "Spade" ] );
	await switchTo( missing , "Garden" );
	await expect( titlesOf( missing ) ).toHaveText( [ "Seeds" ] );
	// Without the other one, the board that is left cannot be deleted.
	await missing.locator( "#board-button" ).click();
	await missing.getByRole( "menuitem" , { name: "Delete board" } ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( missing.locator( "#board-name" ) ).toHaveText( "Home" );
	await missing.locator( "#board-button" ).click();
	await expect( missing.getByRole( "menuitem" ) ).toHaveText( [ "Home" , "New board" , "Rename board" ] );
	await owner.keyboard.press( "Escape" );
});

test( "who is here, and who made a card and changed it last" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { agreed: true } , async ( { mine , theirs , page } ) => {
		await expect( mine.locator( "#here .host-face" ) ).toHaveText( [ "A" ] );
		await expect( mine.locator( "#here" ) ).toHaveAttribute( "title" , /Ann/ );

		await mine.getByRole( "button" , { name: "First of hers" , exact: true } ).click();
		await expect( mine.locator( "#panel-who" ) ).toContainText( "Made by Ann." );
		await expect( mine.locator( "#panel-who" ) ).toContainText( "Last changed by Ann, " );
		await owner.keyboard.press( "Escape" );
		await theirs.getByRole( "button" , { name: "Tickets" , exact: true } ).click();
		await expect( theirs.locator( "#panel-who" ) ).toContainText( "Made by Sam." );
		await theirs.locator( "#panel-done" ).check();
		await page.keyboard.press( "Escape" );
		await mine.getByRole( "button" , { name: "Tickets" , exact: true } ).click();
		await expect( mine.locator( "#panel-who" ) ).toContainText( "Made by you." );
		await expect( mine.locator( "#panel-who" ) ).toContainText( "Last changed by Ann, " );
		// Closing goes a step back, and that would end the loading of the next page.
		await expect( owner ).toHaveURL( /\/card\// );
		await owner.keyboard.press( "Escape" );
		await expect( owner ).not.toHaveURL( /\/card\// );
	});
	// A board that is not shared says nothing of this.
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await frame.getByRole( "button" , { name: "Milk" , exact: true } ).click();
	await expect( frame.getByLabel( "Title" ) ).toHaveValue( "Milk" );
	await expect( frame.locator( "#panel-who" ) ).toBeHidden();
	await expect( frame.locator( "#here" ) ).toBeHidden();
});

test( "a board that is shared shows others what is on it as it changes" , async ( { owner , browser , host } ) => {
	let { frame: mine } = await openBoard( owner , [ { title: "Milk" } ] );
	await newBoard( owner , mine , "Trip" );
	await addCard( mine , "Tickets" );
	await addCard( mine , "Passports" );
	await shareBoard( owner , mine );
	const trip = await idOfBoard( mine , "Trip" );
	const group = await groupOf( mine , trip );
	// A card on the board and the board itself are under the group.
	const members = ( frame , collection , id ) => run( frame , ( collection , id ) => host.docs.access( collection , id ).then( ( { members } ) => members.map( ( { group } ) => group ) ) , collection , id );
	expect( await members( mine , "boards" , trip ) ).toEqual( [ group ] );
	const tickets = await mine.evaluate( async () => ( await host.docs.list( "cards" ) ).find( ( doc ) => doc.data.title === "Tickets" ).id );
	expect( await members( mine , "cards" , tickets ) ).toEqual( [ group ] );

	await together( { owner , browser , host } , "Ann" , async ( { page } ) => {
		// The invitation was made in another page.
		mine = await openFor( owner , host , `/board/${trip}` );
		// She opens the app before she is in the group, and has a board of her own.
		let theirs = await openFor( page , host );
		await expect( theirs.locator( "#board-name" ) ).toHaveText( "Todo" );
		await addCard( theirs , "Her own" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Her own" ] );
		const other = await accountOf( theirs );
		// Her menu is open when the board comes, and the keyboard stays where it is.
		await theirs.locator( "#board-button" ).click();
		await expect( theirs.getByRole( "menuitem" ) ).toHaveText( [ "Todo" , "New board" , "Rename board" ] );
		await page.keyboard.press( "ArrowDown" );
		await expect( theirs.getByRole( "menuitem" , { name: "New board" } ) ).toBeFocused();
		await answering( owner , "yes" , () => run( mine , ( group , account ) => host.groups.change( group , { account , can: "change" } ).then( () => "" ) , group , other ) );
		await expect( theirs.getByRole( "menuitem" ) ).toHaveText( [ "Todo" , "Trip" , "New board" , "Rename board" , "Delete board" ] );
		await expect( theirs.getByRole( "menuitem" , { name: "New board" } ) ).toBeFocused();
		await theirs.getByRole( "menuitem" , { name: "Trip" } ).click();
		await expect( titlesOf( theirs ) ).toHaveText( [ "Tickets" , "Passports" ] );
		// She is a member, who does not manage the board.
		await expect( theirs.locator( "#share-button:visible, #link-button:visible" ) ).toHaveCount( 0 );
		await expect( theirs.locator( "#people-button" ) ).toBeVisible();
		await theirs.locator( "#board-button" ).click();
		await expect( theirs.getByRole( "menuitem" ) ).toHaveText( [ "Todo" , "Trip" , "New board" , "Rename board" ] );
		await page.keyboard.press( "Escape" );
		await expect( theirs.locator( "#read-only" ) ).toBeHidden();

		// Both see what the other does, with no reload.
		const stay = await theirs.locator( ".list-cards" ).first().evaluate( ( one ) => one.scrollTop );
		await addCard( mine , "Money" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Tickets" , "Passports" , "Money" ] );
		await theirs.getByRole( "button" , { name: "Done: Passports" } ).click();
		await expect( mine.getByRole( "button" , { name: "Done: Passports" } ) ).toHaveAttribute( "aria-pressed" , "true" );
		await answering( page , "yes" , () => addCard( theirs , "Her card" ) );
		await expect( titlesOf( mine ) ).toHaveText( [ "Tickets" , "Passports" , "Money" , "Her card" ] );
		expect( await theirs.locator( ".list-cards" ).first().evaluate( ( one ) => one.scrollTop ) ).toBe( stay );
		// Her card is in the group, and her own board is still her own.
		const her = await mine.evaluate( async () => ( await host.docs.list( "cards" ) ).find( ( doc ) => doc.data.title === "Her card" ) );
		expect( her.data.board ).toBe( trip );
		expect( await members( theirs , "cards" , her.id ) ).toEqual( [ group ] );
		await owner.goto( "/todo" );
		const home = await frameOf( owner );
		await expect( titlesOf( home ) ).toHaveText( [ "Milk" ] );
		await expect( home.locator( "#share-button" ) ).toBeVisible();
	});
});
