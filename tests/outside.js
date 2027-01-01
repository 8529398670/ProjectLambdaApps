// What the tests of cards from elsewhere share: Claude, and the browser extension in a browser of its own.
import { createServer } from "node:http";
import { cp , mkdtemp , readFile , rm , writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "../../ProjectLambda/tests/browser/node_modules/@playwright/test/index.mjs";
import { fromMenu } from "../../ProjectLambda/tests/browser/fixtures.js";
import { expect } from "./board.js";

export const body = ( page ) => page.locator( "#manage-body" );
export const field = ( page , name ) => body( page ).getByLabel( name , { exact: true } );

// Claude calls a tool with what the screen said.
export async function claudeOf( page , app = null ) {
	await fromMenu( page , "#bar-claude" );
	await field( page , "Name" ).fill( "Laptop" );
	if ( app ) await field( page , "App" ).selectOption( { label: app } );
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

// withExtension runs work in a browser that has the extension. press opens its window, and connect goes
// from its settings, with the address filled in, through the yes of a person for one of their accounts.
export async function withExtension( host , work ) {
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
	const connect = async ( settings , person , account = null ) => {
		await settings.locator( "#start" ).click();
		await settings.locator( "#asking" ).waitFor();
		const code = await settings.locator( "#code" ).textContent();
		const opened = context.waitForEvent( "page" );
		await settings.locator( "#open" ).click();
		const link = ( await opened ).url();
		// The person says yes where they are signed in.
		await person.goto( link );
		await expect( body( person ) ).toContainText( code );
		await expect( body( person ) ).toContainText( "an extension of this browser" );
		if ( account ) await body( person ).getByLabel( "Your account" , { exact: true } ).selectOption( account );
		await body( person ).getByRole( "button" , { name: "Let it in" , exact: true } ).click();
		await expect( settings.locator( "#said" ) ).toHaveText( /^Connected/ );
	};
	try {
		await work( { context , id , site , press , connect , errors } );
	} finally {
		await context.close();
		site.close();
		await rm( folder , { recursive: true , force: true } );
	}
}
