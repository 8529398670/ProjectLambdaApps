// Plays back hours of made-up flights whose way is known, and checks that watch-sky tells of each that
// comes over a zone once and in time, and of no other. It needs nothing but node: node tests/sky.js
import assert from "node:assert/strict";
import { cpSync , mkdtempSync , readFileSync , rmSync , writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join as joined } from "node:path";

// The host puts shared/places into the folder of the lambda, and so does this.
const folder = mkdtempSync( joined( tmpdir() , "sky-" ) );
process.on( "exit" , () => rmSync( folder , { recursive: true } ) );
const root = joined( import.meta.dirname , ".." );
cpSync( joined( root , "lambdas/watch-sky" ) , folder , { recursive: true } );
cpSync( joined( root , "shared/places" ) , joined( folder , "shared/places" ) , { recursive: true } );
writeFileSync( joined( folder , "package.json" ) , '{"type": "module"}' );
const { bearing , distance , move } = await import( joined( folder , "shared/places/place.js" ) );
const { Sky , join , predict , readAnswer } = await import( joined( folder , "sky.js" ) );
// The one that asks is given a server of this test, and waits for it less long.
const feed = readFileSync( joined( folder , "feed.js" ) , "utf8" );
const server = createServer( ( request , answer ) => {
	const kind = Number( request.url.match( /dist\/(\d+)$/ )[ 1 ] );
	if ( kind === 1 ) answer.end( JSON.stringify( { ac: [ { hex: "a1" , lat: 1 , lon: 2 } ] } ) );
	if ( kind === 2 ) answer.writeHead( 429 , { "Retry-After": "90" } ).end( "slow down" );
	if ( kind === 3 ) answer.end( "<html>" );
});
await new Promise( ( done ) => { server.listen( 0 , "127.0.0.1" , done ); } );
writeFileSync( joined( folder , "feed.js" ) , feed.replace( /https:[^"]+/ , `http://127.0.0.1:${server.address().port}` ).replace( "20_000" , "300" ) );
globalThis.host = { fetch };
const { ask } = await import( joined( folder , "feed.js" ) );
const { words } = await import( joined( folder , "words.js" ) );

const MILE = 1852;
const EVERY = 5;
const START = Date.UTC( 2027 , 0 , 1 );
const HOME = { lat: 40.65 , lon: -73.8 };

// random gives the same numbers each time.
let seed = 7;
function random( from = 0 , to = 1 ) {
	seed = ( seed * 1103515245 + 12345 ) % 2147483648;
	return from + seed / 2147483648 * ( to - from );
}

// path gives where a flight is in each second. Each leg has how long it takes and how it turns.
function path( { from , heading , knots , feet , climb = 0 , legs } ) {
	const spots = [];
	let [ place , way , height ] = [ from , heading , feet ];
	for ( const { time , turn = 0 } of legs ) {
		for ( let at = 0; at < time; at++ ) {
			spots.push( { ...place , track: ( way % 360 + 360 ) % 360 , feet: height , knots , climb } );
			// A great circle changes its direction on the way, and somebody who flies straight is on one.
			const next = move( place , way + turn / 2 , knots * MILE / 3600 );
			if ( !turn ) way = bearing( place , next ) + ( bearing( next , move( place , way , knots * MILE / 3600 * 2 ) ) - bearing( place , next ) );
			else way += turn;
			place = next;
			height = Math.max( 0 , height + climb / 60 );
		}
	}
	return spots;
}

const rowOf = ( hex , { lat , lon , track , feet , knots , climb } , age ) => ( { hex , flight: `${hex.toUpperCase()}  ` , desc: "BOEING 737-800" , lat , lon , track: Number( track.toFixed( 2 ) ) , alt_baro: Math.round( feet / 25 ) * 25 , gs: knots , baro_rate: climb , seen_pos: age } );

// enters gives the seconds when a flight comes into a zone, as it really was.
function enters( spots , begin , zone ) {
	const all = [];
	let wasIn = false;
	for ( const [ at , spot ] of spots.entries() ) {
		const isIn = distance( zone , spot ) <= zone.radius && ( !zone.below || spot.feet <= zone.below );
		if ( isIn && !wasIn ) all.push( begin + at );
		wasIn = isIn;
	}
	return all;
}

// play goes through the seconds as the lambda does, and gives who was told when.
function play( sky , flights , seconds , { isAway = () => false , each = () => {} } = {} ) {
	const told = [];
	for ( let at = 0; at < seconds; at += EVERY ) {
		const now = START + at * 1000;
		each( at , now );
		const areas = sky.areas( now );
		if ( areas.length && !isAway( at ) ) {
			const area = areas[ at / EVERY % areas.length ];
			const ac = [];
			for ( const { hex , begin , spots } of flights ) {
				const age = Math.floor( random( 0 , 3 ) );
				const spot = spots[ at - begin - age ];
				if ( spot && distance( area , spot ) <= area.miles * MILE ) ac.push( rowOf( hex , spot , age ) );
			}
			sky.take( readAnswer( { ac } , now ) );
		}
		for ( const { zone , aircraft , after } of sky.due( now ) ) told.push( { zone: zone.id , hex: aircraft.hex , at , after } );
	}
	return told;
}

const tests = {
	"an hour of flights, each told once and in time"() {
		const zone = { ...HOME , account: "a" , name: "Home" , radius: 3000 , minutes: 3 , below: 0 , is_on: true , follows: false };
		const sky = new Sky();
		sky.setZone( "home" , zone );
		const flights = [];
		for ( let number = 0; number < 300; number++ ) {
			// They come from anywhere at the edge, to somewhere near the zone.
			const way = random( 0 , 360 );
			const from = move( HOME , way , 90_000 );
			const aim = move( HOME , random( 0 , 360 ) , random( 0 , 12_000 ) );
			const begin = Math.floor( random( 0 , 3000 ) );
			flights.push( { hex: `f${number}` , begin , spots: path( { from , heading: bearing( from , aim ) , knots: Math.round( random( 120 , 480 ) ) , feet: random( 2000 , 38_000 ) , legs: [ { time: 1500 } ] } ) } );
		}
		const told = play( sky , flights , 3600 );
		let passes = 0;
		for ( const { hex , begin , spots } of flights ) {
			const real = enters( spots , begin , zone ).filter( ( at ) => at < 3600 );
			const mine = told.filter( ( one ) => one.hex === hex );
			assert.ok( mine.length <= 1 , `${hex} was told ${mine.length} times` );
			if ( real.length > 0 ) {
				passes++;
				assert.equal( mine.length , 1 , `${hex} was not told` );
				const ahead = real[ 0 ] - mine[ 0 ].at;
				assert.ok( ahead > 165 && ahead <= 185 , `${hex} was told ${ahead} seconds ahead` );
				assert.ok( Math.abs( mine[ 0 ].after - ahead ) < 8 , `${hex} was said to come in ${mine[ 0 ].after} seconds, and came in ${ahead}` );
			} else if ( mine.length > 0 && mine[ 0 ].at + 200 < 3600 ) {
				// Only one that goes past by the width of a street can be told for nothing.
				const near = Math.min( ...spots.map( ( spot ) => distance( HOME , spot ) ) );
				assert.ok( near < zone.radius + 60 , `${hex} came no nearer than ${near} meters` );
			}
		}
		assert.ok( passes > 50 );
	},

	"an aircraft in a turn is told of when it comes, and not each time it points here"() {
		const zone = { ...HOME , account: "a" , name: "Home" , radius: 2000 , minutes: 3 , below: 0 , is_on: true };
		// It circles 20 km away, and its nose goes over the zone in each round.
		const sky = new Sky();
		sky.setZone( "home" , zone );
		const circling = path( { from: move( HOME , 90 , 20_000 ) , heading: 0 , knots: 250 , feet: 9000 , legs: [ { time: 1800 , turn: 3 } ] } );
		assert.deepEqual( play( sky , [ { hex: "round" , begin: 0 , spots: circling } ] , 1800 ) , [] );
		// This one turns onto its last way and then comes.
		const other = new Sky();
		other.setZone( "home" , zone );
		const from = move( HOME , 90 , 30_000 );
		const before = path( { from , heading: 180 , knots: 200 , feet: 4000 , legs: [ { time: 60 } , { time: 30 , turn: 3 } ] } );
		const last = before.at( -1 );
		const spots = [ ...before , ...path( { from: last , heading: bearing( last , HOME ) , knots: 200 , feet: 4000 , legs: [ { time: 600 } ] } ) ];
		const told = play( other , [ { hex: "comes" , begin: 0 , spots } ] , 690 );
		assert.equal( told.length , 1 );
		const [ real ] = enters( spots , 0 , zone );
		assert.ok( real - told[ 0 ].at > 150 , `told ${real - told[ 0 ].at} seconds ahead` );
	},

	"only aircraft below the height count, by the height that they will have"() {
		const zone = { ...HOME , account: "a" , radius: 2000 , minutes: 3 , below: 5000 , is_on: true };
		const from = move( HOME , 270 , 40_000 );
		const flight = ( hex , feet , climb ) => ( { hex , begin: 0 , spots: path( { from , heading: bearing( from , HOME ) , knots: 240 , feet , climb , legs: [ { time: 500 } ] } ) } );
		const sky = new Sky();
		sky.setZone( "home" , zone );
		const told = play( sky , [ flight( "high" , 12_000 , 0 ) , flight( "low" , 3000 , 0 ) , flight( "sinks" , 9000 , -1200 ) , flight( "climbs" , 3000 , 1500 ) ] , 500 );
		assert.deepEqual( told.map( ( { hex } ) => hex ).sort() , [ "low" , "sinks" ] );
	},

	"a service that is gone for a while loses only what it has to, and a restart tells nothing twice"() {
		const zone = { ...HOME , account: "a" , radius: 2000 , minutes: 3 , below: 0 , is_on: true };
		const from = move( HOME , 0 , 60_000 );
		const flights = [ { hex: "one" , begin: 0 , spots: path( { from , heading: bearing( from , HOME ) , knots: 300 , feet: 9000 , legs: [ { time: 900 } ] } ) } ];
		const [ real ] = enters( flights[ 0 ].spots , 0 , zone );
		const sky = new Sky();
		sky.setZone( "home" , zone );
		// It is away just when the flight is due, and comes back 100 seconds before the pass.
		const told = play( sky , flights , 900 , { isAway: ( at ) => at > 60 && at < real - 100 } );
		assert.equal( told.length , 1 );
		assert.ok( real - told[ 0 ].at <= 105 && real - told[ 0 ].at > 90 );
		const again = new Sky( JSON.parse( JSON.stringify( sky.note() ) ).told );
		again.setZone( "home" , zone );
		assert.deepEqual( play( again , flights , 900 ) , [] );
	},

	"a zone that goes with somebody is where they are"() {
		const sky = new Sky();
		sky.setZone( "me" , { account: "a" , radius: 1500 , minutes: 2 , below: 0 , is_on: true , follows: true } );
		// Nobody is there, so there is nothing to ask.
		assert.deepEqual( sky.areas( START ) , [] );
		// They drive north for half an hour. Every 2 minutes a flight crosses the road where they are then.
		const drive = ( at ) => move( HOME , 0 , at * 25 );
		const flights = [];
		const real = [];
		for ( let meet = 240; meet < 1700; meet += 120 ) {
			const from = move( drive( meet ) , 90 , 300 * 130 );
			const begin = meet - 300;
			flights.push( { hex: `f${meet}` , begin , spots: path( { from , heading: bearing( from , drive( meet ) ) , knots: 130 * 3600 / MILE , feet: 5000 , legs: [ { time: 600 } ] } ) } );
			real.push( `f${meet}` );
		}
		const told = play( sky , flights , 1800 , { each: ( at , now ) => { if ( at % 20 === 0 ) sky.setLook( "a" , drive( at ) , now + 60_000 ); } } );
		// The zone is taken to stay where it is, so a flight that crosses ahead of them counts only once they
		// are near: 1500 meters at 25 a second are the last minute.
		assert.deepEqual( told.map( ( { hex } ) => hex ).sort() , real.sort() );
		for ( const { hex , at } of told ) {
			const ahead = Number( hex.slice( 1 ) ) - at;
			assert.ok( ahead >= 55 && ahead < 140 , `${hex} was told ${ahead} seconds ahead` );
		}
		// A minute after the page was closed it is over.
		assert.deepEqual( sky.areas( START + 1900_000 ) , [] );
	},

	"nobody sees what is around the zones of others"() {
		const sky = new Sky();
		const far = { lat: 51.47 , lon: -0.45 };
		sky.setZone( "home" , { ...HOME , account: "a" , radius: 2000 , minutes: 3 , is_on: true } );
		sky.setZone( "other" , { ...far , account: "b" , radius: 2000 , minutes: 3 , is_on: true } );
		const row = ( hex , place ) => rowOf( hex , { ...place , track: 90 , feet: 5000 , knots: 200 , climb: 0 } , 0 );
		sky.take( readAnswer( { ac: [ row( "here" , HOME ) , row( "there" , far ) ] } , START ) );
		assert.deepEqual( sky.shown( "a" , START ).items.map( ( { hex } ) => hex ) , [ "here" ] );
		assert.deepEqual( sky.shown( "a" , START ).passes.map( ( { zone } ) => zone ) , [ "home" ] );
		assert.deepEqual( sky.shown( "b" , START ).items.map( ( { hex } ) => hex ) , [ "there" ] );
		assert.deepEqual( sky.shown( "c" , START ) , { items: [] , passes: [] } );
	},

	"one question covers zones that are near each other, and says nothing exact"() {
		const near = Array.from( { length: 30 } , () => ( { ...move( HOME , random( 0 , 360 ) , random( 0 , 50_000 ) ) , miles: 31 } ) );
		const areas = join( near );
		assert.equal( areas.length , 1 );
		for ( const wanted of [ near , [ ...near , { lat: 51.47 , lon: -0.45 , miles: 40 } , { lat: -33.9 , lon: 179.99 , miles: 40 } , { lat: -33.9 , lon: -179.9 , miles: 40 } ] ] ) {
			const all = join( wanted );
			for ( const one of wanted ) assert.ok( all.some( ( area ) => distance( area , one ) / MILE + one.miles <= area.miles ) , "a zone is not covered" );
			assert.deepEqual( join( [ ...wanted ].reverse() ) , all );
			for ( const { lat , lon , miles } of all ) {
				assert.ok( miles <= 250 );
				for ( const value of [ lat , lon ] ) assert.ok( Math.abs( value * 20 - Math.round( value * 20 ) ) < 1e-6 );
			}
		}
	},

	"odd answers do no harm"() {
		for ( const answer of [ null , {} , [] , { ac: "no" } , "text" ] ) assert.throws( () => readAnswer( answer , START ) );
		const odd = [ null , 7 , {} , { hex: "a" } , { hex: "a" , lat: "1" , lon: 2 } , { hex: "a" , lat: 100 , lon: 2 } , { hex: "b" , lat: 1 , lon: 2 } ];
		const list = readAnswer( { ac: odd } , START );
		assert.deepEqual( list.map( ( { hex , name } ) => [ hex , name ] ) , [ [ "b" , "B" ] ] );
		assert.equal( predict( list[ 0 ] , { lat: 1 , lon: 2 , radius: 1000 , minutes: 3 } , START ) , null );
		const sky = new Sky( "no" );
		for ( const data of [ null , {} , { account: "a" } , { account: "a" , radius: 5 , minutes: 2 } ] ) sky.setZone( "x" , data );
		assert.equal( sky.zones.size , 0 );
	},

	async "a service that is slow, wrong or gone is said to be so"() {
		const place = { lat: 1 , lon: 2 };
		assert.equal( ( await ask( { ...place , miles: 1 } ) )[ 0 ].hex , "a1" );
		await assert.rejects( ask( { ...place , miles: 2 } ) , { message: "it answered 429" , wait: 90_000 } );
		await assert.rejects( ask( { ...place , miles: 3 } ) );
		await assert.rejects( ask( { ...place , miles: 4 } ) , { isLate: true } );
		server.closeAllConnections();
		server.close();
		await assert.rejects( ask( { ...place , miles: 1 } ) );
	},

	"the words say what comes, from where and when"() {
		const found = { zone: { name: "Home" } , aircraft: { name: "UAL1511" , type: "BOEING 737-800" } , after: 118 , feet: 3480 , from: 92 };
		assert.deepEqual( words( found ) , { title: "UAL1511 over Home in 2 minutes" , text: "BOEING 737-800, from the east, at 3,500 feet" } );
		assert.deepEqual( words( { zone: { name: "" } , aircraft: { name: "A1" , type: "" } , after: 3 , feet: null , from: null } ) , { title: "A1 over your zone now" , text: "" } );
	},
};

let failed = 0;
for ( const [ name , work ] of Object.entries( tests ) ) {
	try {
		await work();
		console.log( `ok: ${name}` );
	} catch ( error ) {
		failed++;
		console.error( `failed: ${name}\n${error.stack.split( "\n" ).slice( 0 , 4 ).join( "\n" )}` );
	}
}
process.exit( failed ? 1 : 0 );
