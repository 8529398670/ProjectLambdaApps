// The board with docs that the host can read, which the owner has signed.
import { callsOf , expect , openBoard , test } from "./board.js";

test.use( { isReadable: true } );

test( "the board adds, sorts and searches" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "pears" } , { title: "Apples" , note: "for the éclairs" } ] );
	const calls = await callsOf( owner );
	const list = frame.locator( '.list[data-list="todo"]' );
	const titles = list.locator( ".face-title" );
	const field = frame.getByRole( "textbox" , { name: "Add a card to To do" } );
	await field.fill( "Milk" );
	await field.press( "Enter" );
	await expect( titles ).toHaveText( [ "pears" , "Apples" , "Milk" ] );
	await list.locator( ".list-sort > button" ).click();
	await frame.getByRole( "menuitem" , { name: "By title" } ).click();
	await expect( titles ).toHaveText( [ "Apples" , "Milk" , "pears" ] );
	const search = frame.getByRole( "textbox" , { name: "Find cards" } );
	for ( const [ text , found ] of [ [ "ECLAIR" , "Apples" ] , [ "mil" , "Milk" ] ] ) {
		await search.fill( text );
		await expect( titles ).toHaveText( [ found ] );
	}
	// The host does the search.
	expect( calls.some( ( { verb } ) => verb === "docs.query" ) ).toBe( true );
	expect( calls.some( ( { verb } ) => verb === "docs.changes" ) ).toBe( false );
} );
