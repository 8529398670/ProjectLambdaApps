// Cards that come from elsewhere: from Claude, from another service, and from the browser extension.
import { createServer } from "node:http";
import { cp , mkdtemp , readFile , rm , writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "../../ProjectLambda/tests/browser/node_modules/@playwright/test/index.mjs";
import { fromMenu } from "../../ProjectLambda/tests/browser/fixtures.js";
import { cardsOf , expect , newBoard , openBoard , openFor , run , test , titlesOf } from "./board.js";

test.use( { isAlone: "board outside" } );

const body = ( page ) => page.locator( "#manage-body" );
const field = ( page , name ) => body( page ).getByLabel( name , { exact: true } );
const reminders = ( frame ) => frame.evaluate( async () => ( await host.schedules.list( { prefix: "card:" } ) ).items.map( ( { input } ) => input ) );

// With this pick of the owner, a key opens no docs at all.
const noKeys = () => test.skip( process.env.TEST_LEVEL === "private" , "keys open nothing there" );

// Claude calls a tool with what the screen said.
async function claudeOf( page ) {
	await fromMenu( page , "#bar-claude" );
	await field( page , "Name" ).fill( "Laptop" );
	await body( page ).locator( "form" ).getByRole( "button" , { name: "Connect Claude" } ).click();
	await field( page , "Address of the connector" ).waitFor();
	const [ address , header , value ] = await Promise.all( [ "Address of the connector" , "Name of the header" , "Value of the header" ].map( ( one ) => field( page , one ).inputValue() ) );
	const ask = async ( method , params = {} ) => {
		const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" , "io.modelcontextprotocol/clientCapabilities": {} };
		const answer = await fetch( address , {
			method: "POST",
			headers: { [ header ]: value , "Content-Type": "application/json" , "MCP-Protocol-Version": "2026-07-28" , "Mcp-Method": method , ...params.name && { "Mcp-Name": params.name } },
			body: JSON.stringify( { jsonrpc: "2.0" , id: 1 , method , params: { ...params , _meta } } ),
		});
		return ( await answer.json() ).result;
	};
	return { ask , use: async ( name , input ) => {
		const { content , isError } = await ask( "tools/call" , { name , arguments: input } );
		return isError ? content[ 0 ].text : JSON.parse( content[ 0 ].text );
	}};
}

test( "Claude adds a card with a day, on a board that only devices can read" , async ( { owner } ) => {
	noKeys();
	const { frame } = await openBoard( owner , [ { title: "There" } ] );
	const claude = await claudeOf( owner );
	const tools = ( await claude.ask( "tools/list" ) ).tools;
	expect( tools.map( ( { name } ) => name ) ).toEqual( expect.arrayContaining( [ "add-card" , "create_docs" ] ) );
	const { id , reminder } = await claude.use( "add-card" , { title: "From Claude" , due: "2090-03-01" , time: "14:30" } );
	expect( reminder ).toBe( true );
	expect( await claude.use( "add-card" , { title: "Wrong" , due: "2090-02-31" } ) ).toContain( "bad_input" );
	const again = ( await openFor( owner , { address: new URL( owner.url() ).origin } ) ) ?? frame;
	await expect( titlesOf( again ) ).toHaveText( [ "There" , "From Claude" ] );
	await expect( again.locator( ".face-due:visible" ) ).toHaveCount( 1 );
	// The page finds the reminder as it would have made it, and leaves it.
	await owner.waitForTimeout( 1500 );
	expect( await reminders( again ) ).toEqual( [ { card: id , at: "2090-03-01T14:30" , says: "A card is due" } ] );
	// It has a place between others, as one that a person added.
	await run( again , () => host.docs.list( "cards" ).then( ( all ) => Number.isFinite( all.find( ( { data } ) => data.title === "From Claude" ).data.order ) ? "" : "no order" ) );
});

test( "a webhook adds a card, and the same event only once" , async ( { owner , host } ) => {
	const { frame } = await openBoard( owner , [] );
	await newBoard( owner , frame , "Inbox" );
	const board = ( await run( frame , () => host.docs.list( "boards" ).then( ( all ) => all.find( ( { data } ) => data.name === "Inbox" ).id ) ) );
	await owner.goto( `${host.address}/_host/people` );
	await body( owner ).getByRole( "button" , { name: "Add an incoming webhook" } ).click();
	await field( owner , "Name" ).fill( "mail" );
	await field( owner , "App" ).selectOption( { label: "Todo" } );
	await body( owner ).getByLabel( "What runs" ).selectOption( "apps/lambdas/card-in" );
	await field( owner , "cards" ).selectOption( { label: "Only add" } );
	await body( owner ).getByLabel( "The other service waits" ).check();
	await body( owner ).getByRole( "button" , { name: "Save" } ).click();
	await expect( field( owner , "Address" ) ).toHaveValue( /\/_host\/hooks\/in\// );
	const address = await field( owner , "Address" ).inputValue();
	const send = async ( query , card , id ) => ( await fetch( address + query , { method: "POST" , headers: { "Content-Type": "application/json" , "webhook-id": id } , body: JSON.stringify( card ) } ) ).status;
	expect( await send( "" , { title: "First" , link: "https://a.example/1" } , "one" ) ).toBe( 200 );
	expect( await send( "" , { title: "First" , link: "https://a.example/1" } , "one" ) ).toBe( 200 );
	expect( await send( `?board=${board}` , { text: "Second\nwith more" } , "two" ) ).toBe( 200 );
	const again = await openFor( owner , host );
	const cards = await cardsOf( again );
	expect( Object.keys( cards ).sort() ).toEqual( [ "First" , "Second" ] );
	expect( [ cards.First.note , cards.Second.note , cards.Second.board ] ).toEqual( [ "https://a.example/1" , "with more" , board ] );
});

test( "the extension, from the first press to a key that was stopped" , async ( { owner , host } ) => {
	noKeys();
	const { frame } = await openBoard( owner , [ { title: "There" } ] );
	await newBoard( owner , frame , "Reading" );
	const folder = await mkdtemp( path.join( tmpdir() , "extension-" ) );
	const site = createServer( ( _ , answer ) => { answer.setHeader( "Content-Type" , "text/html" ); answer.end( "<!doctype html><title>A good  read</title>" ); } );
	await new Promise( ( done ) => { site.listen( 0 , "127.0.0.1" , done ); } );
	await cp( path.join( import.meta.dirname , "../clients/todo-extension" ) , path.join( folder , "made" ) , { recursive: true } );
	await writeFile( path.join( folder , "made/script.js" ) , await host.command( "script-library" ) );
	const { key } = JSON.parse( await readFile( path.join( folder , "made/manifest.json" ) , "utf8" ) );
	const { createHash } = await import( "node:crypto" );
	const id = createHash( "sha256" ).update( Buffer.from( key , "base64" ) ).digest( "hex" ).slice( 0 , 32 ).replace( /./g , ( digit ) => String.fromCharCode( 97 + Number.parseInt( digit , 16 ) ) );
	const context = await chromium.launchPersistentContext( path.join( folder , "profile" ) , { channel: "chromium" , headless: true , args: [ `--disable-extensions-except=${path.join( folder , "made" )}` , `--load-extension=${path.join( folder , "made" )}` ] } );
	const errors = [];
	context.on( "weberror" , ( error ) => errors.push( String( error.error() ) ) );
	// The window of an extension cannot be opened by a test, so its page is in a tab, and is told
	// which tab the person is on, as the browser says it after a press.
	const press = async () => {
		const page = await context.newPage();
		await page.addInitScript( ( url ) => { chrome.tabs.query = async () => [ { title: "A good  read" , url } ]; } , `http://127.0.0.1:${site.address().port}/` );
		await page.goto( `chrome-extension://${id}/add.html` );
		return page;
	};
	try {
		let popup = await press();
		await expect( popup.locator( "#said" ) ).toHaveText( "Connect this extension to your boards first." );
		await expect( popup.locator( "#connect" ) ).toBeVisible();
		await popup.close();

		const settings = await context.newPage();
		await settings.goto( `chrome-extension://${id}/connect.html` );
		await settings.locator( "#address" ).fill( `http://127.0.0.1:${site.address().port}` );
		await settings.locator( "#start" ).click();
		await expect( settings.locator( "#said" ) ).toHaveText( /no address of a host|cannot be reached/ , { timeout: 40_000 } );
		await settings.locator( "#address" ).fill( `${host.address}/todo/card/1` );
		await settings.locator( "#start" ).click();
		const code = await settings.locator( "#code" ).textContent();
		const opened = context.waitForEvent( "page" );
		await settings.locator( "#open" ).click();
		const link = ( await opened ).url();
		// The person says yes where they are signed in.
		await owner.goto( link );
		await expect( body( owner ) ).toContainText( code );
		await expect( body( owner ) ).toContainText( "an extension of this browser" );
		await body( owner ).getByRole( "button" , { name: "Let it in" , exact: true } ).click();
		await expect( settings.locator( "#said" ) ).toHaveText( /^Connected/ );
		await settings.close();

		popup = await press();
		await expect( popup.locator( "#title" ) ).toHaveValue( "A good  read" );
		await popup.locator( "#board" ).selectOption( { label: "Reading" } );
		await popup.locator( "#title" ).press( "Enter" );
		await expect( popup.locator( "#said" ) ).toHaveText( "Added" );
		await expect.poll( () => popup.isClosed() ).toBe( true );
		const again = await openFor( owner , host );
		const card = ( await cardsOf( again ) )[ "A good read" ];
		expect( card.note ).toBe( `http://127.0.0.1:${site.address().port}/` );
		expect( card.board ).toBeTruthy();
		// It remembers the board.
		popup = await press();
		await expect( popup.locator( "#board" ).locator( "option:checked" ) ).toHaveText( "Reading" );
		await popup.close();

		await owner.goto( `${host.address}/_host/keys` );
		const row = body( owner ).locator( ".shell-row" , { hasText: "extension" } );
		await row.getByRole( "button" , { name: "Stop it" , exact: true } ).click();
		await row.getByRole( "button" , { name: "Press again" } ).click();
		await expect( row ).toHaveCount( 0 );
		popup = await press();
		await expect( popup.locator( "#said" ) ).toHaveText( "The connection was ended. Connect again." );
		await expect( popup.locator( "#connect" ) ).toBeVisible();
		await popup.close();
		popup = await press();
		await expect( popup.locator( "#said" ) ).toHaveText( "Connect this extension to your boards first." );
		expect( errors ).toEqual( [] );
	} finally {
		await context.close();
		site.close();
		await rm( folder , { recursive: true , force: true } );
	}
});
