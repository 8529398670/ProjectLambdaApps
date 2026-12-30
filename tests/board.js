// What the tests of the board share. The host that they run against, and most of what they do
// with it, come from the host's own tests, in the folder beside this repo.
import { expect , frameOf , forgetNames , invite , isOpen , join } from "../../ProjectLambda/tests/browser/fixtures.js";
import { answering , run } from "../../ProjectLambda/tests/browser/share.js";

export { breakCalls , callsOf , expect , frameOf , mendCalls , refuseCalls , test } from "../../ProjectLambda/tests/browser/fixtures.js";
export { checkOf , LONG , SIZES } from "../../ProjectLambda/tests/browser/fits.js";

// openBoard starts with these cards on the first board and no others. The first board itself is
// never deleted, because the ID of a deleted doc cannot be used again, but the others are.
export async function openBoard( page , cards = [] , view = "" ) {
	await page.goto( "/todo" );
	let frame = await frameOf( page );
	const ids = await frame.evaluate( async ( cards ) => {
		for ( const { id } of await host.docs.list( "cards" ) ) await host.docs.delete( "cards" , id );
		for ( const { id } of await host.docs.list( "boards" ) ) if ( id !== "main" ) await host.docs.delete( "boards" , id );
		const ids = [];
		for ( const card of cards ) {
			const made = await host.docs.create( "cards" , { note: "" , list: "todo" , done: false , order: ( ids.length + 1 ) * 1024 , ...card } );
			ids.push( made.id );
		}
		return ids;
	} , cards );
	await page.goto( "/todo" + view.replace( "ID" , ids[ 0 ] ) );
	frame = await frameOf( page );
	return { frame , ids };
}

// What the tests of boards with other people share.
export { comeBack , goAway , isSent } from "../../ProjectLambda/tests/browser/waiting.js";
export { answering , run };

// openFor opens the page for a person, at a view, and gives its frame.
export async function openFor( page , host , view = "" ) {
	await page.goto( `${host.address}/todo${view}` );
	return frameOf( page );
}

// together runs with the owner and somebody else, who has never been at the host. work gets
// their page and the context in which it is, with the size of a window if asked.
export async function together( { owner , browser , host } , name , work , options = {} ) {
	await forgetNames( owner );
	const link = await invite( owner , host );
	const context = await browser.newContext( options );
	try {
		const page = await context.newPage();
		await join( page , link , name );
		await isOpen( page );
		await owner.evaluate( () => Letting.vouch() );
		await work( { page , context } );
	} finally {
		await context.close();
	}
}

// visit opens an address in a browser that nobody uses yet, as somebody with a link does.
export async function visit( browser , address , work , options = {} ) {
	const context = await browser.newContext( options );
	try {
		const page = await context.newPage();
		await page.goto( address );
		await work( page , await frameOf( page ) );
	} finally {
		await context.close();
	}
}

// The ID of the account of the person who has this page.
export const accountOf = ( frame ) => frame.evaluate( () => host.me.id );

// addCard puts a card at the end of a list, as a person does.
export async function addCard( frame , title , list = "To do" ) {
	const field = frame.getByRole( "textbox" , { name: `Add a card to ${list}` } );
	await field.fill( title );
	await field.press( "Enter" );
}

// newBoard makes a board with the menu, and waits until it is shown.
export async function newBoard( page , frame , name ) {
	await frame.locator( "#board-button" ).click();
	await frame.getByRole( "menuitem" , { name: "New board" } ).click();
	await page.locator( "#ask-input" ).fill( name );
	await page.locator( "#ask-yes" ).click();
	await expect( frame.locator( "#board-name" ) ).toHaveText( name );
}

// switchTo shows another board with the menu.
export async function switchTo( frame , name ) {
	await frame.locator( "#board-button" ).click();
	await frame.getByRole( "menuitem" , { name , exact: true } ).click();
	await expect( frame.locator( "#board-name" ) ).toHaveText( name );
}

// shareBoard presses Share and says yes, and waits until all of it is shared.
export async function shareBoard( page , frame ) {
	await frame.locator( "#share-button" ).click();
	await page.locator( "#ask-yes" ).click();
	await expect( frame.locator( "#people-button" ) ).toBeVisible();
	await expect( frame.locator( "#share-button" ) ).toBeHidden( { timeout: 30_000 } );
}

// groupOf gives the group of the board that is shown, with the ID of the board.
export const groupOf = ( frame , board ) => frame.evaluate( async ( board ) => ( await host.docs.get( "boards" , board ) ).data.group , board );

// The titles of the cards in each list, by the ID of the list.
export const titlesOf = ( frame , list = "todo" ) => frame.locator( `.list[data-list="${list}"] .face-title` );

// The cards of all boards with their data, by title.
export const cardsOf = ( frame ) => frame.evaluate( () => host.docs.list( "cards" ).then( ( all ) => Object.fromEntries( all.map( ( doc ) => [ doc.data.title , doc.data ] ) ) ) );

const middleOf = async ( element ) => {
	const box = await element.boundingBox();
	return { x: box.x + box.width / 2 , y: box.y + box.height / 2 };
};

// drag takes a card by its title and lets go just past the middle of another one, or before it.
export async function drag( page , from , to , part = 0.8 , beforeDrop = async () => {} ) {
	const start = await middleOf( from );
	const box = await to.locator( "xpath=.." ).boundingBox();
	const end = { x: box.x + box.width - 20 , y: box.y + box.height * part };
	await page.mouse.move( start.x , start.y );
	await page.mouse.down();
	for ( let step = 0; step <= 20; step++ ) {
		await page.mouse.move( start.x + ( end.x - start.x ) * step / 20 , start.y + ( end.y - start.y ) * step / 20 );
		await page.waitForTimeout( 15 );
	}
	await page.waitForTimeout( 200 );
	await beforeDrop();
	await page.mouse.up();
}

// The ID of a board by its name.
export const idOfBoard = ( frame , name ) => frame.evaluate( async ( name ) => ( await host.docs.list( "boards" ) ).find( ( doc ) => doc.data.name === name )?.id , name );

// trip makes a board with cards, shares it with a person who can change it, or only read it, and
// opens it for both. work gets the pages, and the frames of the owner, called mine, and of the other.
export async function trip( { owner , browser , host } , { can = "change" , cards = [ "Tickets" , "Passports" ] , agreed = false } , work , options = {} ) {
	let { frame: mine } = await openBoard( owner , [] );
	await newBoard( owner , mine , "Trip" );
	for ( const title of cards ) await addCard( mine , title );
	await shareBoard( owner , mine );
	const id = await idOfBoard( mine , "Trip" );
	const group = await groupOf( mine , id );
	await together( { owner , browser , host } , "Ann" , async ( { page } ) => {
		// The invitation was made in another page.
		mine = await openFor( owner , host , `/board/${id}` );
		const theirs = await openFor( page , host );
		const other = await accountOf( theirs );
		await answering( owner , "yes" , () => run( mine , ( group , account , can ) => host.groups.change( group , { account , can } ).then( () => "" ) , group , other , can ) );
		await theirs.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
		await switchTo( theirs , "Trip" );
		// A person who changes is asked once before the first card goes into the group.
		if ( agreed ) await answering( page , "yes" , () => addCard( theirs , "First of hers" ) );
		await work( { mine , theirs , page , id , group , other } );
	} , options );
}

export const accessOf = ( frame , collection , id ) => run( frame , ( collection , id ) => host.docs.access( collection , id ).then( ( { members } ) => members.map( ( { group } ) => group ?? null ) ) , collection , id );

