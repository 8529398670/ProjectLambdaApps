// What flies where, and who has to be told. Nothing in here waits or asks anybody, so that the tests can
// play back an hour in a moment. Times are in milliseconds, heights in feet and speeds in knots, as
// aircraft say them.
import { MILE , distance , flatten , move , normal , turned } from "./shared/places/place.js";

// An aircraft that flies this many sea miles in a minute is among the fastest that carry passengers.
const MILES_A_MINUTE = 10;
// How far around a zone aircraft are shown at least, and how large the circle of one question can be.
const LEAST_MILES = 25;
const MOST_MILES = 250;
// Two places share one question if its circle is not larger than this.
const SHARED_MILES = 150;
// The middle of a question is rounded to this many degrees, about 5 km, so that the service does not
// learn where anybody lives. The circle is larger by as much.
const GRID = 0.05;
const GRID_MILES = 3;

// A turn of less than this many degrees in a second is a straight line with noise.
const LEAST_TURN = 0.3;
// A turn is taken to go on for a minute, and then to end.
const TURN_LASTS = 60;
const STEP = 2;
// Nearer than this many seconds a turn does not matter any more, because each way leads over the zone.
const NEAR = 30;
const CLIMB_LASTS = 120;

const OLD = 60_000;
// As long as an aircraft was not on its way to a zone, until it counts as a new flight over it.
const FORGET = 10 * 60_000;
const MOST_TOLD = 500;
const MOST_SHOWN = 300;

const number = ( value ) => typeof value === "number" && Number.isFinite( value ) ? value : null;
const text = ( value ) => typeof value === "string" ? value.trim().slice( 0 , 60 ) : "";

// readAircraft takes one from the answer of the service, or gives null if it has no use.
function readAircraft( row , now ) {
	const [ lat , lon ] = [ number( row?.lat ) , number( row?.lon ) ];
	const hex = text( row?.hex ).toLowerCase();
	if ( !hex || lat === null || lon === null || Math.abs( lat ) > 90 || Math.abs( lon ) > 180 ) return null;
	return {
		hex , lat , lon,
		name: text( row.flight ) || text( row.r ) || hex.toUpperCase(),
		type: text( row.desc ) || text( row.t ),
		is_down: row.alt_baro === "ground",
		feet: number( row.alt_geom ) ?? number( row.alt_baro ),
		knots: number( row.gs ),
		track: number( row.track ),
		climb: number( row.baro_rate ) ?? number( row.geom_rate ) ?? 0,
		turn: 0,
		at: now - Math.max( 0 , number( row.seen_pos ) ?? 0 ) * 1000,
	};
}

// readAnswer gives the aircraft in an answer of the service. One that is odd does not lose the rest.
export function readAnswer( answer , now ) {
	const rows = answer?.ac ?? answer?.aircraft;
	if ( !Array.isArray( rows ) ) throw new Error( "the answer has no aircraft in it" );
	return rows.map( ( row ) => readAircraft( row , now ) ).filter( Boolean );
}

// entry gives the seconds until something that flies straight is in a circle around 0, or null.
function entry( { x , y } , vx , vy , radius , most ) {
	const c = x * x + y * y - radius * radius;
	if ( c <= 0 ) return 0;
	const a = vx * vx + vy * vy;
	const b = x * vx + y * vy;
	const root = b * b - a * c;
	if ( a === 0 || b >= 0 || root < 0 ) return null;
	const after = ( -b - Math.sqrt( root ) ) / a;
	return after <= most ? after : null;
}

// fly follows an aircraft that goes on turning for so many seconds, and gives when it is in the circle.
function fly( from , heading , speed , turn , turnFor , radius , most ) {
	const spot = { ...from };
	let at = 0;
	for ( ; at < Math.min( turnFor , most ); at += STEP ) {
		const way = ( heading + turn * STEP / 2 ) * Math.PI / 180;
		const [ vx , vy ] = [ speed * Math.sin( way ) , speed * Math.cos( way ) ];
		const found = entry( spot , vx , vy , radius , STEP );
		if ( found !== null ) return at + found;
		spot.x += vx * STEP;
		spot.y += vy * STEP;
		heading += turn * STEP;
	}
	const way = heading * Math.PI / 180;
	const found = entry( spot , speed * Math.sin( way ) , speed * Math.cos( way ) , radius , most - at );
	return found === null ? null : at + found;
}

// predict gives when an aircraft is over a zone, in seconds from now, with its height then. It gives null
// if that is not within the minutes of the zone.
export function predict( aircraft , zone , now ) {
	const { knots , track , feet , climb } = aircraft;
	if ( aircraft.is_down || knots === null || track === null || now - aircraft.at > OLD ) return null;
	const speed = knots * MILE / 3600;
	const age = Math.max( 0 , now - aircraft.at ) / 1000;
	const most = zone.minutes * 60;
	const away = distance( zone , aircraft );
	if ( away > zone.radius + speed * ( most + age ) ) return null;
	const spot = flatten( zone , aircraft );
	// North on the flat map is not quite north for somebody to the side of its middle.
	const ahead = flatten( zone , move( aircraft , track , 1000 ) );
	const heading = Math.atan2( ahead.x - spot.x , ahead.y - spot.y ) * 180 / Math.PI;
	// It is a little further than when it was seen.
	const way = heading * Math.PI / 180;
	spot.x += speed * age * Math.sin( way );
	spot.y += speed * age * Math.cos( way );
	const turn = Math.abs( aircraft.turn ) < LEAST_TURN ? 0 : aircraft.turn;
	const after = fly( spot , heading , speed , turn , turn ? TURN_LASTS : 0 , zone.radius , most );
	if ( after === null ) return null;
	// Something in a turn points at many places that it never goes to, so it has to come either way.
	if ( turn && after > NEAR && fly( spot , heading , speed , 0 , 0 , zone.radius , most + TURN_LASTS ) === null ) return null;
	const height = feet === null ? null : Math.max( 0 , feet + climb / 60 * Math.min( age + after , CLIMB_LASTS ) );
	if ( zone.below && ( height === null || height > zone.below ) ) return null;
	const from = after === 0 ? null : normal( Math.atan2( spot.x , spot.y ) * 180 / Math.PI );
	return { after , feet: height , from };
}

// Questions for the service

const coarse = ( { lat , lon , miles } ) => ( {
	lat: Number( ( Math.round( lat / GRID ) * GRID ).toFixed( 2 ) ),
	lon: Number( ( Math.round( lon / GRID ) * GRID ).toFixed( 2 ) ),
	miles: Math.min( miles + GRID_MILES , MOST_MILES ),
});

// around gives a circle that has both in it.
function around( a , b ) {
	const apart = distance( a , b ) / MILE;
	if ( apart + b.miles <= a.miles ) return a;
	if ( apart + a.miles <= b.miles ) return b;
	const miles = ( apart + a.miles + b.miles ) / 2;
	const way = flatten( a , b );
	const middle = move( a , Math.atan2( way.x , way.y ) * 180 / Math.PI , ( miles - a.miles ) * MILE );
	return miles > SHARED_MILES ? null : coarse( { ...middle , miles: Math.ceil( miles ) } );
}

// join covers circles with as few as it easily can. The same ones give the same, in any order.
export function join( wanted ) {
	const sorted = [ ...wanted ].sort( ( a , b ) => b.miles - a.miles || a.lat - b.lat || a.lon - b.lon );
	const areas = [];
	for ( const one of sorted.map( coarse ) ) {
		let isIn = false;
		for ( const [ at , area ] of areas.entries() ) {
			const both = around( area , one );
			if ( !both || both.miles > Math.max( SHARED_MILES , area.miles ) ) continue;
			areas[ at ] = both;
			isIn = true;
			break;
		}
		if ( !isIn ) areas.push( one );
	}
	return areas;
}

const milesOf = ( { radius , minutes } ) => Math.min( MOST_MILES , Math.max( LEAST_MILES , Math.ceil( radius / MILE + MILES_A_MINUTE * minutes ) ) );

// readZone takes what it needs of a doc, or gives null if that is no zone.
function readZone( id , data ) {
	const zone = { id };
	for ( const name of [ "radius" , "minutes" , "below" ] ) zone[ name ] = number( data?.[ name ] );
	if ( typeof data?.account !== "string" || zone.radius === null || zone.minutes === null ) return null;
	Object.assign( zone , { account: data.account , name: text( data.name ) , follows: data.follows === true , is_on: data.is_on === true , lat: number( data.lat ) , lon: number( data.lon ) } );
	return zone.follows || zone.lat !== null && zone.lon !== null ? zone : null;
}

export class Sky {
	zones = new Map();
	// Who has the map open, by their account, each with the place where they are and until when it counts.
	looks = new Map();
	aircraft = new Map();
	// When an aircraft was last on its way to a zone whose person knows, by both their IDs.
	told = new Map();

	constructor( told = [] ) {
		if ( Array.isArray( told ) ) this.told = new Map( told );
	}

	setZone( id , data ) {
		const zone = readZone( id , data );
		if ( zone ) this.zones.set( id , zone ); else this.zones.delete( id );
	}

	setLook( account , place , until ) {
		const isPlace = number( place?.lat ) !== null && number( place?.lon ) !== null;
		this.looks.set( account , { place: isPlace ? { lat: place.lat , lon: place.lon } : null , until } );
	}

	// placed gives a zone with where it is now, or null if it goes with somebody who is not there.
	placed( zone ) {
		if ( !zone.follows ) return zone;
		const place = this.looks.get( zone.account )?.place;
		return place ? { ...zone , ...place } : null;
	}

	clean( now ) {
		for ( const [ account , { until } ] of this.looks ) if ( until <= now ) this.looks.delete( account );
		for ( const [ hex , { at } ] of this.aircraft ) if ( now - at > OLD ) this.aircraft.delete( hex );
		for ( const [ key , at ] of this.told ) if ( now - at > FORGET ) this.told.delete( key );
	}

	// areas gives what to ask for: around the zones that are on, and all those of who looks.
	areas( now ) {
		this.clean( now );
		const all = [ ...this.zones.values() ].filter( ( zone ) => zone.is_on || this.looks.has( zone.account ) );
		return join( all.map( ( zone ) => this.placed( zone ) ).filter( Boolean ).map( ( zone ) => ( { lat: zone.lat , lon: zone.lon , miles: milesOf( zone ) } ) ) );
	}

	// take learns where aircraft are, and how they turn from where they pointed before.
	take( list ) {
		for ( const one of list ) {
			const before = this.aircraft.get( one.hex );
			if ( before && before.at >= one.at ) continue;
			const time = before ? ( one.at - before.at ) / 1000 : 0;
			if ( time > 1 && time < 30 && one.track !== null && before.track !== null ) one.turn = turned( before.track , one.track ) / time;
			this.aircraft.set( one.hex , one );
		}
	}

	// due gives who has to be told of what, each once. They count as told from then on.
	due( now ) {
		const found = [];
		for ( const zone of this.zones.values() ) {
			const placed = zone.is_on ? this.placed( zone ) : null;
			if ( !placed ) continue;
			for ( const aircraft of this.aircraft.values() ) {
				const pass = predict( aircraft , placed , now );
				if ( !pass ) continue;
				const key = `${zone.id}|${aircraft.hex}`;
				if ( !this.told.has( key ) ) found.push( { key , zone , aircraft , ...pass } );
				this.told.set( key , now );
			}
		}
		return found;
	}

	// note is what has to last over a restart.
	note() {
		const told = [ ...this.told ].sort( ( [ , one ] , [ , other ] ) => other - one ).slice( 0 , MOST_TOLD );
		return { told };
	}

	// shown gives what somebody sees on their map: what is around their own zones, and nothing else, so
	// that nobody learns where others have theirs.
	shown( account , now ) {
		const own = [ ...this.zones.values() ].filter( ( zone ) => zone.account === account ).map( ( zone ) => this.placed( zone ) ).filter( Boolean );
		const all = [];
		const passes = [];
		for ( const one of this.aircraft.values() ) {
			const away = Math.min( ...own.map( ( zone ) => distance( zone , one ) / MILE - milesOf( zone ) ) );
			if ( one.is_down || !( away <= 0 ) ) continue;
			const { hex , name , type , feet , knots , track , at } = one;
			all.push( { away , hex , name , type , feet , knots , track , at , lat: Number( one.lat.toFixed( 5 ) ) , lon: Number( one.lon.toFixed( 5 ) ) } );
			for ( const zone of own ) {
				const pass = zone.is_on ? predict( one , zone , now ) : null;
				if ( pass ) passes.push( { hex , zone: zone.id , at: Math.round( now + pass.after * 1000 ) } );
			}
		}
		all.sort( ( a , b ) => a.away - b.away );
		const items = all.slice( 0 , MOST_SHOWN ).map( ( { away: _ , ...one } ) => one );
		const hexes = new Set( items.map( ( { hex } ) => hex ) );
		return { items , passes: passes.filter( ( { hex } ) => hexes.has( hex ) ).sort( ( a , b ) => a.at - b.at ).slice( 0 , 50 ) };
	}
}
