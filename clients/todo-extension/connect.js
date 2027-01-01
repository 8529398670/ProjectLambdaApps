// Asks the host for a key. This is a tab and not the window of the extension, because that one closes
// when the page of the host opens, and would wait for the answer no more.
import { ask } from "./script.js";
import { byId , fillTexts , forget , isAway , keep , kept , say } from "./common.js";

const APP = { app: "todo" , client: "extension" };

function show( part , text = null , isTrouble = false ) {
	for ( const id of [ "where" , "asking" , "there" ] ) byId( id ).hidden = id !== part;
	byId( "said" ).textContent = text ? say( text ) : "";
	byId( "said" ).classList.toggle( "trouble" , isTrouble );
}

const WHY = { refused: "refused" , not_found: "over" };

async function start() {
	byId( "start" ).disabled = true;
	let link = null;
	try {
		// Somebody may paste the address of a board.
		const { origin } = new URL( byId( "address" ).value );
		const asked = await ask( { address: origin , ...APP } );
		link = asked.link;
		byId( "code" ).textContent = asked.code;
		byId( "open" ).onclick = () => chrome.tabs.create( { url: asked.link } );
		show( "asking" );
		byId( "open" ).focus();
		await keep( await asked.key() );
		show( "there" , "connected" );
	} catch ( error ) {
		const why = isAway( error ) ? "offline" : link ? WHY[ error.code ] ?? "failed" : "bad_address";
		show( "where" , why , true );
		byId( "address" ).focus();
	} finally {
		byId( "start" ).disabled = false;
	}
}

fillTexts();
byId( "where" ).addEventListener( "submit" , ( event ) => {
	event.preventDefault();
	start();
});
byId( "another" ).addEventListener( "click" , () => {
	show( "where" );
	byId( "address" ).focus();
});
byId( "forget" ).addEventListener( "click" , async () => {
	await forget();
	show( "where" );
	byId( "address" ).focus();
});
if ( ( await kept() ).length > 0 ) show( "there" , "connected" );
else show( "where" );
