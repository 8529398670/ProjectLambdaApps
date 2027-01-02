// Sky. The list of zones is the view "/", a new one is "/new", and a zone "/zone/<id>". The lambda
// sky-zones saves them, and watch-sky writes what is in the air while somebody looks.
import { startMap } from "./map.js";

const byId = ( id ) => document.getElementById( id );
const ZONES = "lambdas/sky-zones";
const message = byId( "message" );

// How often the page says that somebody looks, in milliseconds. It counts for a minute.
const LOOKS = 20_000;
const FOLLOWS = 10_000;
// Without a word of watch-sky for this long, it is not there.
const QUIET = 30_000;
const RADII = [ 500 , 1000 , 2000 , 3000 , 5000 , 10_000 , 20_000 , 50_000 ];
const MINUTES = [ 1 , 2 , 3 , 5 , 10 ];
const HEIGHTS = [ 0 , 2000 , 5000 , 10_000 , 20_000 , 30_000 ];
const USUAL = { name: "" , follows: false , radius: 2000 , minutes: 3 , below: 0 , is_on: true };
const FOOT = 0.3048;

const make = ( name , look = "" , ...children ) => {
	const element = document.createElement( name );
	if ( look ) element.className = look;
	element.append( ...children );
	return element;
};
const mayChange = () => !host.link && ![ "viewer" , "visitor" ].includes( host.me.role );
const number = ( value , digits = 0 ) => value.toLocaleString( [] , { maximumFractionDigits: digits } );
const minutesOf = ( count ) => count === 1 ? host.text( "unit.minute" ) : host.text( "unit.minutes" , { count: number( count , 1 ) } );
const radiusOf = ( meters ) => host.text( "unit.km" , { km: number( meters / 1000 , 1 ) , miles: number( meters / 1609.344 , 1 ) } );

let map = null;
let zones = [];
let isListed = false;
// The zone in the form: its ID, or null for a new one, and its place.
let draft = null;
// Where the person is, while they go with their zones.
let here = null;
let stopFollowing = null;
// What watch-sky said last, and when that came. Its clock is not the one of this computer.
let sky = { items: [] , passes: [] };
let heardAt = 0;
let clock = Infinity;
let waitsSince = 0;

// Zones on the map

const placed = ( zone ) => zone.follows ? here && { ...zone , ...here } : zone;

function readDraft() {
	return {
		name: byId( "name" ).value.trim(),
		follows: byId( "follows" ).checked,
		radius: Number( byId( "radius" ).value ),
		minutes: Number( byId( "minutes" ).value ),
		below: Number( byId( "below" ).value ),
		is_on: byId( "is-on" ).checked,
	};
}

const draftPlaced = () => {
	if ( !draft ) return null;
	const given = readDraft();
	const place = given.follows ? here : draft.place;
	return place && { ...given , ...place , isDraft: true };
};

function drawZones() {
	const others = zones.filter( ( { id } ) => id !== draft?.id ).map( placed );
	map?.setZones( [ ...others , draftPlaced() ].filter( Boolean ) );
}

// What is in the air

function timeOf( at ) {
	const seconds = ( at - Date.now() ) / 1000;
	return seconds < 30 ? host.text( "coming.now" ) : minutesOf( Math.max( 1 , Math.round( seconds / 60 ) ) );
}

const factsOf = ( { feet , knots } ) => [ feet !== null && host.text( "aircraft.feet" , { feet: number( Math.round( feet / 100 ) * 100 ) } ) , knots !== null && host.text( "aircraft.knots" , { knots: number( knots ) } ) ].filter( Boolean ).join( ", " );

const cardOf = ( one ) => make( "div" , "aircraft" , make( "strong" , "" , one.name ) , make( "span" , "" , one.type ) , make( "span" , "" , factsOf( one ) ) );

function drawComing() {
	const isFresh = Date.now() - heardAt < QUIET;
	const names = new Map( zones.map( ( { id , name } ) => [ id , name ] ) );
	const byHex = new Map( sky.items.map( ( one ) => [ one.hex , one ] ) );
	const passes = isFresh ? sky.passes.filter( ( { zone , hex } ) => names.has( zone ) && byHex.has( hex ) ) : [];
	const rows = passes.map( ( { zone , hex , at } ) => {
		const one = byHex.get( hex );
		return make( "li" , "" , make( "strong" , "" , one.name ) , make( "span" , "" , host.text( "coming.row" , { zone: names.get( zone ) , time: timeOf( at ) } ) ) , make( "span" , "muted" , [ one.type , factsOf( one ) ].filter( Boolean ).join( ", " ) ) );
	});
	byId( "coming-list" ).replaceChildren( ...rows );
	byId( "coming-none" ).hidden = rows.length > 0;
	byId( "coming" ).hidden = zones.length === 0 || !byId( "form" ).hidden && !draft?.id;
}

function drawProblem() {
	const isWanted = mayChange() && !document.hidden && zones.some( placed );
	if ( !isWanted ) waitsSince = 0; else waitsSince ||= Date.now();
	const isQuiet = isWanted && Date.now() - Math.max( heardAt , waitsSince ) > QUIET;
	const text = isQuiet ? host.text( "message.not_watched" ) : isWanted && sky.is_down ? host.text( "message.service_away" ) : "";
	if ( byId( "problem" ).textContent !== text ) byId( "problem" ).textContent = text;
	byId( "problem" ).hidden = !text;
}

// hear takes what watch-sky wrote, with its times as the clock here has them.
function hear( data ) {
	if ( !data ) return;
	heardAt = Date.now();
	clock = Math.min( clock , heardAt - data.at );
	const moved = ( one ) => ( { ...one , at: one.at + clock } );
	sky = { is_down: data.is_down , items: data.items.map( moved ) , passes: data.passes.map( moved ) };
	map?.setAircraft( sky.items , sky.passes.map( ( { hex } ) => hex ) );
	drawComing();
	drawProblem();
}

// look has the aircraft written for the next minute. Nobody waits for it, and the next one comes soon.
async function look() {
	if ( !mayChange() || zones.length === 0 || document.hidden && !stopFollowing ) return;
	try {
		await host.call( ZONES , { action: "look" , ...here } );
	} catch ( error ) {
		if ( error.code === "bad_input" ) message.show( host.text( "message.not_set_up" ) );
	}
}

// Going with the person

function drawFollow() {
	byId( "follow" ).hidden = !mayChange() || !zones.some( ( { follows } ) => follows );
	byId( "follow-button" ).textContent = host.text( stopFollowing ? "follow.stop" : "follow.start" );
	byId( "follow-text" ).hidden = Boolean( stopFollowing );
}

function endFollowing() {
	stopFollowing?.();
	stopFollowing = null;
	here = null;
	host.awake.off().catch( () => {} );
	drawFollow();
	drawZones();
	look();
}

function follow() {
	if ( stopFollowing ) {
		endFollowing();
		return;
	}
	let isFirst = true;
	let saidAt = 0;
	const take = ( place ) => {
		if ( place.is_lost ) {
			message.show( host.text( "message.lost" ) );
			return;
		}
		here = { lat: place.latitude , lon: place.longitude };
		drawZones();
		if ( isFirst ) map?.show( zones.filter( ( zone ) => zone.follows ).map( placed ) );
		isFirst = false;
		if ( Date.now() - saidAt < FOLLOWS ) return;
		saidAt = Date.now();
		look();
	};
	// It ends by itself too: a press in the bar of the host, or somebody who does not allow it.
	const ended = ( error ) => {
		if ( error ) message.show( host.text( "message.no_location" ) );
		endFollowing();
	};
	stopFollowing = host.place.follow( take , { exact: true , ended } );
	host.awake.on().catch( () => {} );
	drawFollow();
}

// The list

function stateOf( zone ) {
	if ( !zone.is_on ) return host.text( "list.off" );
	const about = host.text( zone.below ? "list.state_below" : "list.state" , { radius: radiusOf( zone.radius ) , minutes: minutesOf( zone.minutes ) , feet: number( zone.below ) } );
	return zone.follows ? `${host.text( "list.with_you" )}, ${about}` : about;
}

function drawList() {
	const focused = document.activeElement?.dataset.zone;
	const sorted = zones.toSorted( ( a , b ) => a.name.localeCompare( b.name ) );
	byId( "list-zones" ).replaceChildren( ...sorted.map( ( zone ) => {
		const row = make( "button" , "row-button" , make( "span" , "row-title" , zone.name ) , make( "span" , "muted" , stateOf( zone ) ) );
		row.type = "button";
		row.dataset.zone = zone.id;
		row.addEventListener( "click" , () => go( `/zone/${zone.id}` ) );
		return row;
	}));
	byId( "list-zones" ).hidden = zones.length === 0;
	byId( "list-empty" ).hidden = !isListed || zones.length > 0 || !mayChange();
	byId( "list-viewer" ).hidden = mayChange();
	byId( "list-new" ).hidden = !mayChange();
	if ( focused ) byId( "list-zones" ).querySelector( `[data-zone="${CSS.escape( focused )}"]` )?.focus();
}

// The form

// pick shows a value that somebody gave in another way too.
function pick( id , values , value , textOf ) {
	const all = values.includes( value ) ? values : [ ...values , value ].sort( ( a , b ) => a - b );
	byId( id ).replaceChildren( ...all.map( ( one ) => new Option( textOf( one ) , one , false , one === value ) ) );
}

function drawPlace() {
	const { follows } = readDraft();
	byId( "place" ).hidden = follows;
	byId( "follows-help" ).hidden = !follows;
	byId( "map-hint" ).hidden = !draft || follows || Boolean( draft.place );
	byId( "place-text" ).classList.toggle( "text-danger" , draft.isAsked && !draft.place );
	byId( "place-text" ).textContent = draft.place ? host.text( "form.place" , { lat: draft.place.lat.toFixed( 4 ) , lon: draft.place.lon.toFixed( 4 ) } ) : host.text( "form.no_place" );
	drawZones();
}

function openForm( zone ) {
	const { id = null , ...data } = zone ?? USUAL;
	draft = { id , base: JSON.stringify( data ) , place: Number.isFinite( data.lat ) ? { lat: data.lat , lon: data.lon } : null , isAsked: false };
	byId( "form-title" ).textContent = zone ? zone.name : host.text( "form.new" );
	byId( "name-field" ).error = "";
	byId( "name" ).value = data.name;
	byId( "follows" ).checked = data.follows;
	byId( "is-on" ).checked = data.is_on;
	pick( "radius" , RADII , data.radius , radiusOf );
	pick( "minutes" , MINUTES , data.minutes , minutesOf );
	pick( "below" , HEIGHTS , data.below ?? 0 , ( feet ) => feet ? host.text( "form.feet" , { feet: number( feet ) , meters: number( Math.round( feet * FOOT / 10 ) * 10 ) } ) : host.text( "form.any" ) );
	byId( "delete" ).hidden = !zone;
	drawPlace();
}

function setPlace( place , isShown = false ) {
	draft.place = place;
	drawPlace();
	if ( isShown ) map?.show( [ draftPlaced() ] );
}

// act disables the buttons of the form while it saves, and says what went wrong.
async function act( work , failed ) {
	const buttons = [ "save" , "delete" ].map( byId );
	for ( const button of buttons ) button.disabled = true;
	try {
		await work();
	} catch ( error ) {
		const isMissing = error.code === "bad_input" && error.details?.field === "seen_by" || error.code === "only_lambdas";
		message.show( host.text( isMissing ? "message.not_set_up" : error.code === "too_many" ? "message.too_many" : failed ) );
	} finally {
		for ( const button of buttons ) button.disabled = false;
	}
}

byId( "form" ).addEventListener( "submit" , ( event ) => {
	event.preventDefault();
	const { name , ...given } = readDraft();
	draft.isAsked = true;
	byId( "name-field" ).error = name ? "" : host.text( "form.no_name" );
	drawPlace();
	if ( !name ) byId( "name" ).focus();
	if ( !name || !given.follows && !draft.place ) return;
	act( async () => {
		await host.call( ZONES , { action: "save" , name , ...given , ...given.follows ? {} : draft.place , ...draft.id && { zone: draft.id } } );
		await go( "/" , { back: true } );
	} , "message.not_saved" );
});
byId( "delete" ).addEventListener( "click" , () => act( async () => {
	await host.call( ZONES , { action: "delete" , zone: draft.id } );
	await go( "/" , { back: true } );
} , "message.not_deleted" ) );
for ( const id of [ "follows" , "radius" , "is-on" ] ) byId( id ).addEventListener( "change" , drawPlace );
byId( "place-middle" ).addEventListener( "click" , () => { if ( map ) setPlace( map.middle() , true ); } );
byId( "place-here" ).addEventListener( "click" , async () => {
	const mine = draft;
	try {
		const place = await host.place.once( { exact: true } );
		if ( place && draft === mine ) setPlace( { lat: place.latitude , lon: place.longitude } , true );
	} catch {
		message.show( host.text( "message.no_location" ) );
	}
});

// Views

let shown = null;

function show() {
	const id = host.view.match( /^\/zone\/([^/]+)$/ )?.[ 1 ] ?? null;
	const isNew = host.view === "/new" && mayChange();
	const zone = zones.find( ( one ) => one.id === id );
	// Until the zones are here nobody knows whether this one is.
	if ( id && !zone && !isListed ) return;
	const view = zone || isNew ? "form" : id ? "missing" : "list";
	for ( const one of [ "list" , "missing" , "form" ] ) byId( one ).hidden = one !== view;
	const isOther = shown !== host.view;
	shown = host.view;
	if ( view !== "form" ) {
		draft = null;
		byId( "map-hint" ).hidden = true;
		drawZones();
	} else if ( isOther || zone && draft?.base !== JSON.stringify( ( ( { id: _ , ...data } ) => data )( zone ) ) ) {
		openForm( zone );
	}
	drawList();
	drawFollow();
	drawComing();
	drawProblem();
	if ( !isOther ) return;
	byId( "panel" ).scrollTop = 0;
	if ( isNew && matchMedia( "(pointer: fine)" ).matches ) byId( "name" ).focus();
	if ( view !== "form" ) map?.show( zones.map( placed ).filter( Boolean ) ); else if ( zone ) map?.show( [ placed( zone ) ].filter( Boolean ) );
}

async function go( view , options ) {
	await host.go( view , options );
	show();
}

byId( "list-new" ).addEventListener( "click" , () => go( "/new" ) );
byId( "follow-button" ).addEventListener( "click" , follow );
for ( const id of [ "cancel" , "missing-back" ] ) byId( id ).addEventListener( "click" , () => go( "/" , { back: true } ) );

await host.ready;
host.on( "view" , show );
// The lists below hear of it by themselves, so the map need not be loaded again.
host.onChange( () => {} );
let isShown = false;
host.docs.watch( "zones" , { limit: 500 } , ( { items } ) => {
	const had = zones.length;
	zones = items.map( ( { id , data } ) => ( { ...data , id } ) );
	isListed = true;
	show();
	if ( !isShown && shown === "/" ) map?.show( zones.map( placed ).filter( Boolean ) );
	isShown = true;
	if ( zones.length !== had ) look();
});
host.docs.watch( "aircraft" , `sky.${host.me.id}` , ( doc ) => hear( doc?.data ) );
setInterval( look , LOOKS );
setInterval( () => { drawComing(); drawProblem(); } , 5000 );
document.addEventListener( "visibilitychange" , () => { if ( !document.hidden ) look(); } );
show();

map = await startMap( {
	text: host.text,
	onAircraft: cardOf,
	onPress( place ) {
		if ( !draft || byId( "follows" ).checked ) return false;
		setPlace( place );
		return true;
	},
}).catch( () => null );
if ( map ) {
	host.onTheme( () => map.setTheme() );
	drawZones();
	map.setAircraft( sky.items , sky.passes.map( ( { hex } ) => hex ) );
	map.show( [ draftPlaced() ?? zones.map( placed ) ].flat().filter( Boolean ) );
} else {
	message.show( host.text( "message.no_map" ) );
}
byId( "place-middle" ).hidden = !map;

await host.shortcuts.add( { id: "new" , keys: "n" , run: () => { if ( mayChange() ) go( "/new" ); } } );
await host.shortcuts.add( { id: "zoom_in" , keys: "+" , run: () => map?.zoomIn() } );
await host.shortcuts.add( { id: "zoom_out" , keys: "-" , run: () => map?.zoomOut() } );
await host.shortcuts.add( { id: "all" , keys: "a" , run: () => map?.show( zones.map( placed ).filter( Boolean ) ) } );
await host.shortcuts.add( { id: "follow" , keys: "g" , run: () => { if ( !byId( "follow" ).hidden && !byId( "list" ).hidden ) follow(); } } );
document.documentElement.dataset.started = "yes";
