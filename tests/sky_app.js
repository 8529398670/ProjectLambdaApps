// What the browser tests of Sky share. They have a repo with Sky alone, whose watch-sky asks a doc what
// flies and not adsb.fi. A page of the tests says there which flights there are.
import { execFileSync } from "node:child_process";
import { appendFileSync , cpSync , mkdtempSync , rmSync , writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect , frameOf } from "../../ProjectLambda/tests/browser/fixtures.js";
import { run } from "../../ProjectLambda/tests/browser/share.js";

const root = path.join( import.meta.dirname , ".." );

// Each flight goes straight on from where it was at the time `at`.
const FEED = `import { move } from "./shared/places/place.js";
import { readAnswer } from "./sky.js";

export async function ask() {
	const { data } = await host.call( "docs.get" , { collection: "flights" , id: "now" } );
	if ( data.problem === "gone" ) throw new Error( "it answered 503" );
	const now = Date.now();
	const ac = data.flights.map( ( { hex , flight , lat , lon , track , gs , alt_baro , at } ) => ( { hex , flight , desc: "BOEING 737-800" , track , gs , alt_baro , baro_rate: 0 , seen_pos: 0 , ...move( { lat , lon } , track , gs * 1852 / 3600 * ( now - at ) / 1000 ) } ) );
	return readAnswer( data.problem === "wrong" ? { message: "no" } : { ac } , now );
}
`;

export function skyRepo() {
	const folder = mkdtempSync( path.join( tmpdir() , "sky-repo-" ) );
	process.on( "exit" , () => rmSync( folder , { recursive: true , force: true } ) );
	for ( const one of [ "pages/sky" , "lambdas/sky-zones" , "lambdas/watch-sky" , "shared/places" , "setup/sky.yaml" ] ) cpSync( path.join( root , one ) , path.join( folder , one ) , { recursive: true } );
	writeFileSync( path.join( folder , "lambdas/watch-sky/feed.js" ) , FEED );
	const change = ( file , from , to ) => execFileSync( "perl" , [ "-pi" , "-e" , `s/${from}/${to}/` , path.join( folder , file ) ] );
	change( "lambdas/watch-sky/config.yaml" , "^collections:" , "collections:\\n  flights: read" );
	change( "pages/sky/config.yaml" , "^collections:" , "collections:\\n  flights: write" );
	appendFileSync( path.join( folder , ".gitignore" ) , "" );
	const git = ( ...words ) => execFileSync( "git" , [ "-C" , folder , "-c" , "user.name=t" , "-c" , "user.email=t@example.com" , ...words ] , { stdio: "ignore" } );
	git( "init" , "-b" , "master" );
	git( "add" , "." );
	git( "commit" , "-m" , "1" );
	return { name: "apps" , folder , apps: [ path.join( folder , "setup/sky.yaml" ) ] , pages: [ "/sky" ] };
}

// plain gives the map a ground without anything from elsewhere.
export const plain = ( context ) => context.route( "https://tiles.openfreemap.org/**" , ( route ) => route.fulfill( {
	headers: { "access-control-allow-origin": "*" },
	json: { version: 8 , sources: {} , layers: [ { id: "ground" , type: "background" , paint: { "background-color": "#c9d6df" } } ] },
}));

// ready sets up the collections as the README says.
export const ready = ( owner ) => owner.evaluate( async () => {
	const { items } = await Transport.send( "collections.all" );
	for ( const [ name , more ] of [ [ "zones" , "" ] , [ "aircraft" , "delete_after: 1m\nthrowaway: true\n" ] ] ) {
		const { id , text , instance } = items.find( ( one ) => one.name === name );
		const wanted = `name: ${name}\nnew_docs: {encryption: host-readable, seen_by: nobody}\nwritten_by: [apps/lambdas/sky-zones, apps/lambdas/watch-sky]\n${more}`;
		if ( text !== wanted ) await Transport.send( "collections.save" , { id , instance: instance.id , base: text , text: wanted } );
	}
});

// turn switches watch-sky on or off, as the button on the screen of the host does.
export const turn = ( owner , isOn ) => owner.evaluate( async ( isOn ) => {
	const { items } = await Transport.send( "accounts.list" );
	const collections = isOn ? { collections: { zones: "change" , aircraft: "change" , flights: "read" } } : {};
	await Transport.send( "always.save" , { instance: items[ 0 ].instance.id , lambda: "apps/lambdas/watch-sky" , is_on: isOn , ...collections } );
} , isOn );

export async function openSky( page , host , view = "" ) {
	await page.goto( `${host.address}/sky${view}` );
	const frame = await frameOf( page );
	await expect( frame.locator( "#map canvas" ) ).toBeVisible();
	return frame;
}

export const call = ( frame , input ) => run( frame , ( input ) => host.call( "lambdas/sky-zones" , input ) , input );
// fly says what is in the air from now on.
export const fly = ( frame , flights , problem = "" ) => run( frame , ( flights , problem ) => {
	const data = { problem , flights: flights.map( ( one ) => ( { at: Date.now() , ...one } ) ) };
	return host.docs.replace( "flights" , "now" , data ).catch( () => host.docs.create( "flights" , data , { id: "now" } ) );
} , flights , problem );
// The host itself has things to say too.
export const notices = ( page ) => page.evaluate( async () => ( await Transport.send( "notices.list" ) ).items.filter( ( { app } ) => app ) );
export { run };
