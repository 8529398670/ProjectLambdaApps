// One board with three lists. The board and each card are docs, and every change
// is written straight to them. Only sorting a list is left to a lambda.

const BOARD = "main";

// Between two cards there is room for many moves before their numbers are too
// close to put another one in the middle.
const STEP = 1024;
const CLOSEST = 0.000001;

// The most changes in one batch.
const BATCH = 500;

const byId = ( id ) => document.getElementById( id );
const panel = byId( "panel" );
const message = byId( "message" );
const board = byId( "board" );
const titleField = byId( "panel-title" );
const noteField = byId( "panel-note" );

// The cards by ID, each with what its doc holds.
let cards = new Map();
// The lists in order, each with its elements.
let lists = [];
// The element of each card, which stays the same so that it keeps the focus.
const faces = new Map();
// The ID of the card in the panel, or null.
let open = null;
// The IDs of the cards that a search found, or null without one.
let found = null;
// The cards that were added here and could not be saved, by ID. They stay on the board
// until they are saved, or the person deletes them.
const lost = new Map();
// What was typed in a note and is not saved yet, by card. Nothing that is read from the
// host may replace it, and it stays until a write of exactly this text went through.
const typed = new Map();
// The cards whose note is being written, and those whose last write failed.
const writing = new Set();
const unwritten = new Set();
// How long after the last key a note is saved, and how long before one that failed is
// tried again.
const QUIET = 500;
const AGAIN = 3000;
let noteTimer = 0;

// Texts of a doc can be missing, because any page or lambda can write one.
const titleOf = ( card ) => String( card.title ?? "" );
const noteOf = ( card ) => String( card.note ?? "" );
const orderOf = ( card ) => Number( card.order ) || 0;

// The lambda has the same rule for two cards with one number.
function cardsIn( list ) {
	return [ ...cards ]
		.map( ( [ id , card ] ) => ( { id , card } ) )
		.filter( ( one ) => one.card.list === list )
		.sort( ( a , b ) => orderOf( a.card ) - orderOf( b.card ) || ( a.id < b.id ? -1 : 1 ) );
}

// Reading and saving

let saving = 0;
let reading = false;
// Whether the docs have to be read again.
let stale = false;
// How many changes were made here, and how many times saving one failed.
let changes = 0;
let failures = 0;
let queue = Promise.resolve();

// The piece for lists marks the page while a card is dragged. Nothing is drawn then.
const isDragging = () => document.documentElement.classList.contains( "host-list-drags" );
const isBusy = () => saving > 0 || isDragging();

// refresh reads the cards again. If something changes here in the meantime, what
// it read is old, and it reads once more when that is over.
async function refresh() {
	stale = true;
	if ( reading ) return;
	reading = true;
	try {
		while ( stale && !isBusy() ) {
			stale = false;
			const before = changes;
			const docs = await host.docs.list( "cards" );
			if ( isBusy() || changes !== before ) {
				stale = true;
				continue;
			}
			takeCards( docs );
			if ( told === "message.not_read" ) message.close();
			if ( told === "message.not_saved_or_read" ) tell( "message.not_saved" );
		}
	} catch {
		// The next change that is saved reads them.
		stale = true;
		const both = told === "message.not_saved" || told === "message.not_saved_or_read";
		tell( both ? "message.not_saved_or_read" : "message.not_read" , "message.try_again" , start );
	} finally {
		reading = false;
	}
}

function takeCards( docs ) {
	cards = new Map( docs.map( ( doc ) => [ doc.id , doc.data ] ) );
	// A card that is there after all, such as when only the answer was lost, is saved.
	for ( const [ id , card ] of lost ) {
		if ( cards.has( id ) ) lost.delete( id );
		else cards.set( id , card );
	}
	for ( const [ id , text ] of typed ) if ( cards.has( id ) ) cards.get( id ).note = text;
	// One in a list that is not there would be lost from sight.
	for ( const card of cards.values() ) {
		if ( !lists.some( ( list ) => list.id === card.list ) ) card.list = lists[ 0 ].id;
	}
	draw();
	if ( searchField.value ) search();
}

// save writes a change that the board shows already. The changes go one after the
// other, so that a card is there before it is changed. After one that failed,
// those waiting behind it are dropped too, because they may build on it. undo is called
// for a change that was not saved, or dropped.
function save( write , { failed = "message.not_saved" , undo = null } = {} ) {
	// Its Undo would take back this change and not that one.
	if ( told === "message.deleted" ) message.close();
	saving++;
	changes++;
	const before = failures;
	queue = queue.then( async () => {
		try {
			if ( failures !== before ) throw new Error( "dropped" );
			await write();
		} catch ( error ) {
			if ( failures === before ) {
				failures++;
				stale = true;
				tell( failed );
			}
			undo?.();
		}
		saving--;
		if ( stale ) refresh();
		else if ( saving === 0 && searchField.value ) search();
	} );
	draw();
}

function change( id , fields ) {
	Object.assign( cards.get( id ) , fields );
	save( () => host.docs.set( "cards" , id , fields ) );
}

function add( list , title ) {
	// It may not have the words that are searched for, and would not be seen.
	emptySearch();
	// An ID of its own lets the card be used before the host has answered.
	const id = Array.from( crypto.getRandomValues( new Uint8Array( 12 ) ) , ( byte ) => byte.toString( 16 ).padStart( 2 , "0" ) ).join( "" );
	const last = cardsIn( list ).at( -1 );
	const card = { title , note: "" , list , order: last ? orderOf( last.card ) + STEP : STEP , done: false };
	cards.set( id , card );
	create( id , card );
}

// create saves a card that is on the board already. If that fails, the card stays with a
// button to try again, so that what was typed is not lost.
function create( id , card ) {
	lost.delete( id );
	const data = { ...card };
	save( async () => {
		try {
			await host.docs.create( "cards" , data , { id } );
		} catch ( error ) {
			// Only the answer was lost before.
			if ( error.code !== "id_taken" ) throw error;
		}
	} , { undo: () => {
		lost.set( id , card );
		draw();
	} } );
}

// remove deletes a card. The host keeps it, so nobody is asked first, and Undo brings it back.
function remove( id ) {
	cards.delete( id );
	typed.delete( id );
	unwritten.delete( id );
	// It was never saved, so there is nothing to delete.
	if ( lost.delete( id ) ) return draw();
	let isDeleted = true;
	const write = async () => {
		// An undo leads to where the change was made, and that is the board. The address follows a
		// moment after the panel has closed.
		for ( let left = 40; left > 0 && host.view === viewOf( id ); left-- ) await new Promise( ( resolve ) => { setTimeout( resolve , 25 ); } );
		await host.docs.delete( "cards" , id );
	};
	save( write , { undo: () => { isDeleted = false; } } );
	tell( "message.deleted" , "message.undo" , async () => {
		await queue;
		if ( isDeleted ) await host.undo();
	} );
}

// move puts a card at a place in a list, counted without the card itself.
function move( id , list , place ) {
	const others = cardsIn( list ).filter( ( one ) => one.id !== id );
	const before = others[ place - 1 ];
	const after = others[ place ];
	if ( before && after && orderOf( after.card ) - orderOf( before.card ) < CLOSEST ) {
		others.splice( place , 0 , { id , card: cards.get( id ) } );
		return renumber( list , others );
	}
	let order = STEP;
	if ( before && after ) order = ( orderOf( before.card ) + orderOf( after.card ) ) / 2;
	else if ( before ) order = orderOf( before.card ) + STEP;
	else if ( after ) order = orderOf( after.card ) - STEP;
	change( id , { list , order } );
}

function renumber( list , all ) {
	const writes = all.map( ( { id , card } , index ) => {
		const fields = { list , order: ( index + 1 ) * STEP };
		Object.assign( card , fields );
		return { verb: "docs.set" , input: { collection: "cards" , id , fields } };
	} );
	save( async () => {
		for ( let at = 0; at < writes.length; at += BATCH ) await host.docs.batch( writes.slice( at , at + BATCH ) );
	} );
}

function sort( list , by ) {
	save( async () => {
		const docs = [ { collection: "cards" , where: { field: "list" , op: "is" , value: list } , change: true } ];
		await host.call( "lambdas/sort-list" , { list , by } , { docs } );
		stale = true;
	} , { failed: "message.not_sorted" } );
}

// Search

const searchField = byId( "search-field" );
let searches = 0;

// search asks the host which cards have the words, so that case and accents count here
// as they do everywhere else. Only the answer to the newest question is shown.
async function search() {
	const mine = ++searches;
	const text = searchField.value.trim();
	const ids = new Set();
	try {
		let cursor;
		while ( text ) {
			const part = await host.docs.query( "cards" , { search: { text , fields: [ "title" , "note" ] } , fields: [] , limit: 500 , cursor } );
			if ( mine !== searches ) return;
			for ( const { id } of part.items ) ids.add( id );
			cursor = part.next;
			if ( !cursor ) break;
		}
	} catch {
		if ( mine === searches ) tell( "message.not_searched" , "message.try_again" , search );
		return;
	}
	if ( told === "message.not_searched" ) message.close();
	found = text ? ids : null;
	draw();
	if ( found ) showFound();
}

// nearestList is the one that a phone shows, or the first one where there is room for all.
function nearestList() {
	const left = byId( "lists" ).getBoundingClientRect().left;
	const away = ( { section } ) => Math.abs( section.getBoundingClientRect().left - left );
	return lists.reduce( ( one , other ) => away( other ) < away( one ) ? other : one );
}

// showFound goes to the first list with a card in it, if a phone shows one without any.
function showFound() {
	const first = lists.find( ( { box } ) => box.items.length > 0 );
	if ( first && nearestList().box.items.length === 0 ) first.section.scrollIntoView( { block: "nearest" , inline: "nearest" } );
}

function emptySearch() {
	if ( !searchField.value ) return;
	searchField.value = "";
	search();
}

searchField.addEventListener( "input" , search );
searchField.addEventListener( "keydown" , ( event ) => { if ( event.key === "Escape" ) emptySearch(); } );
byId( "search" ).addEventListener( "submit" , ( event ) => event.preventDefault() );
byId( "search-empty" ).addEventListener( "click" , () => {
	emptySearch();
	searchField.focus();
} );

// Message

// The name of the text that was shown last, or null.
let told = null;

// tell shows a text for a while, with a button if there is something to do.
function tell( text , button = null , run = null ) {
	told = text;
	message.show( host.text( text ) , button ? { button: host.text( button ) , run } : {} );
}

// Board

function makeList( id , name ) {
	const section = byId( "list-template" ).content.cloneNode( true ).firstElementChild;
	const find = ( selector ) => section.querySelector( selector );
	section.dataset.list = id;
	find( ".list-name" ).textContent = name;

	find( ".list-sort > button" ).setAttribute( "aria-label" , host.text( "list.sort" , { name } ) );
	for ( const button of section.querySelectorAll( "[data-by]" ) ) button.addEventListener( "click" , () => sort( id , button.dataset.by ) );

	const field = find( ".list-add input" );
	field.placeholder = host.text( "list.add" );
	field.setAttribute( "aria-label" , host.text( "list.add_to" , { name } ) );
	const box = find( ".list-cards" );
	find( ".list-add" ).addEventListener( "submit" , ( event ) => {
		event.preventDefault();
		const title = field.value.trim();
		field.value = "";
		// The field keeps the focus, for the next card.
		field.focus();
		if ( !title ) return;
		add( id , title );
		box.scrollTop = box.scrollHeight;
	} );

	box.dataset.list = id;
	box.setAttribute( "aria-label" , name );
	box.addEventListener( "move" , ( event ) => {
		const { item , to , before } = event.detail;
		// Between two cards that a search shows there can be others.
		if ( searchField.value.trim() ) return event.preventDefault();
		const others = to.items.filter( ( other ) => other !== item );
		move( item.dataset.card , to.dataset.list , before ? others.indexOf( before ) : others.length );
	} );
	return { id , name , section , box , field , count: find( ".list-count" ) };
}

// What was read during a drag is drawn after it.
for ( const end of [ "pointerup" , "pointercancel" , "blur" ] ) addEventListener( end , () => setTimeout( () => { if ( stale ) refresh(); } ) );

function makeFace( id ) {
	const face = byId( "card-template" ).content.cloneNode( true ).firstElementChild;
	face.dataset.card = id;
	face.querySelector( ".face-tick" ).addEventListener( "click" , () => change( id , { done: !cards.get( id ).done } ) );
	face.querySelector( ".face-title" ).addEventListener( "click" , () => showView( viewOf( id ) ) );
	face.querySelector( ".face-retry" ).addEventListener( "click" , () => { if ( lost.has( id ) ) create( id , cards.get( id ) ); else saveNotes(); } );
	return face;
}

// The card that has the focus, or null.
const focusedFace = () => document.activeElement?.closest( ".face" ) ?? null;

// step moves the card with the focus by one place, or to the end of a list beside its own. The
// same button in it keeps the focus.
function step( { by = 0 , aside = 0 } ) {
	const face = focusedFace();
	if ( !face || found ) return;
	const focused = document.activeElement;
	const from = lists.findIndex( ( { box } ) => box.contains( face ) );
	const to = lists[ from + aside ]?.box;
	const { items } = lists[ from ].box;
	const place = items.indexOf( face ) + by;
	if ( !to || place < 0 || place >= items.length ) return;
	// Going down, it is still in the list itself.
	const before = aside ? null : items[ by > 0 ? place + 1 : place ] ?? null;
	lists[ from ].box.move( face , to , before );
	focused.focus();
	face.scrollIntoView( { block: "nearest" , inline: "nearest" } );
}

function drawFace( id , card ) {
	if ( !faces.has( id ) ) faces.set( id , makeFace( id ) );
	const face = faces.get( id );
	const done = Boolean( card.done );
	const title = titleOf( card );
	face.classList.toggle( "is-done" , done );
	face.querySelector( ".face-title span" ).textContent = title;
	face.dataset.name = title;
	const isLost = lost.has( id ) || unwritten.has( id );
	face.classList.toggle( "is-lost" , isLost );
	face.querySelector( ".face-retry" ).hidden = !isLost;
	const tick = face.querySelector( ".face-tick" );
	tick.setAttribute( "aria-pressed" , String( done ) );
	tick.setAttribute( "aria-label" , host.text( "card.tick" , { title } ) );
	tick.firstElementChild.className = done ? "bi bi-check-circle-fill" : "bi bi-circle";
	return face;
}

function draw() {
	const shows = ( { id } ) => !found || found.has( id );
	const focused = document.activeElement;
	let count = 0;
	for ( const list of lists ) {
		const wanted = cardsIn( list.id ).filter( shows ).map( ( { id , card } ) => drawFace( id , card ) );
		count += wanted.length;
		list.count.textContent = wanted.length;
		const there = list.box.items;
		// Putting an element in again takes the focus from it.
		const same = there.length === wanted.length && wanted.every( ( face , index ) => face === there[ index ] );
		if ( !same ) list.box.replaceChildren( ...wanted );
	}
	// A card that is in another place now, such as after an undo, keeps the focus.
	if ( focused !== document.activeElement && focused?.closest( ".face" ) && focused.isConnected ) focused.focus();
	// A card can be moved only while all of them are there, or it would land between two that are
	// not next to each other.
	for ( const { box } of lists ) box.toggleAttribute( "disabled" , found !== null );
	byId( "search-empty" ).hidden = found === null;
	const says = found ? host.text( "search.found" , { count } ) : "";
	if ( byId( "search-found" ).textContent !== says ) byId( "search-found" ).textContent = says;
	for ( const id of faces.keys() ) if ( !cards.has( id ) ) faces.delete( id );
	if ( open !== null ) fillPanel();
}

// Panel

// What each field showed before anyone typed in it. Only what a person changed is
// saved, so a field that was just looked at never undoes a change made elsewhere.
const shown = new Map();

function fillPanel() {
	const card = cards.get( open );
	byId( "panel-card" ).hidden = !card;
	byId( "panel-missing" ).hidden = Boolean( card );
	if ( !card ) return;
	for ( const [ field , value ] of [ [ titleField , titleOf( card ) ] , [ noteField , noteOf( card ) ] ] ) {
		// What was typed and is not saved is never replaced.
		if ( field === noteField ? typed.has( open ) : field === document.activeElement && field.value !== shown.get( field ) ) continue;
		if ( field.value !== value ) field.value = value;
		// A field can change the text it is given, such as its line ends.
		shown.set( field , field.value );
	}
	byId( "panel-list" ).value = card.list;
	byId( "panel-done" ).checked = Boolean( card.done );
}

// typeNote takes the text of the note as it is typed, and saves it when typing stops.
function typeNote() {
	if ( !cards.has( open ) ) return;
	typed.set( open , noteField.value );
	cards.get( open ).note = noteField.value;
	clearTimeout( noteTimer );
	noteTimer = setTimeout( saveNotes , QUIET );
	showNoteState();
}

// saveNotes writes every note that was typed and is not saved.
function saveNotes() {
	clearTimeout( noteTimer );
	for ( const id of typed.keys() ) writeNote( id );
}

// writeNote never has two writes of one note at once. If more was typed while one went on,
// the text that is there at its end is written next, so the last one wins.
function writeNote( id ) {
	if ( writing.has( id ) ) return;
	const text = typed.get( id );
	writing.add( id );
	save( async () => {
		try {
			await host.docs.set( "cards" , id , { note: text } );
			unwritten.delete( id );
			if ( typed.get( id ) === text ) typed.delete( id );
		} catch ( error ) {
			// There is nobody to write it for any more.
			if ( error.code === "not_found" ) typed.delete( id );
			else unwritten.add( id );
			if ( typed.get( id ) === text && unwritten.has( id ) ) noteTimer = setTimeout( saveNotes , AGAIN );
		}
		writing.delete( id );
		if ( typed.has( id ) && typed.get( id ) !== text ) writeNote( id );
		showNoteState();
	} , { undo: () => {
		// A change before this one failed, so it was dropped and not tried.
		writing.delete( id );
		unwritten.add( id );
		noteTimer = setTimeout( saveNotes , AGAIN );
		showNoteState();
	} } );
}

// showNoteState says that a note is not saved, beside the note while it is open, and on each card.
function showNoteState() {
	const text = open !== null && unwritten.has( open ) ? host.text( "panel.note_failed" ) : "";
	const field = byId( "panel-note-field" );
	if ( field.error !== text ) {
		field.error = text;
		if ( text ) host.announce( text ).catch( () => {} );
	}
	for ( const [ id , card ] of cards ) if ( unwritten.has( id ) !== faces.get( id )?.classList.contains( "is-lost" ) ) drawFace( id , card );
}

function saveFields() {
	saveNotes();
	if ( !cards.has( open ) ) return;
	const fields = {};
	// Pasted text can have more than one line.
	const title = titleField.value.trim().replace( /\s*\n\s*/g , " " );
	if ( titleField.value !== shown.get( titleField ) && title ) fields.title = title;
	// A card without a title could not be opened again.
	if ( !title ) titleField.value = shown.get( titleField );
	if ( Object.keys( fields ).length === 0 ) return;
	shown.set( titleField , titleField.value );
	change( open , fields );
}

const viewOf = ( id ) => `/card/${id}`;

// showView opens the panel for the card in the address. Closing it is up to the panel.
function showView( view ) {
	const id = view.match( /^\/card\/([^/]+)$/ )?.[ 1 ] ?? null;
	if ( id === null || id === open ) return;
	// One that is open is closed by this, and what was typed in it is saved.
	panel.show( view );
	open = id;
	shown.clear();
	fillPanel();
	showNoteState();
}

panel.addEventListener( "close" , () => {
	const id = open;
	saveFields();
	open = null;
	showNoteState();
	// Safari gives a button no focus when it is pressed, so the panel does not know it.
	faces.get( id )?.querySelector( ".face-title" ).focus();
} );

titleField.addEventListener( "change" , saveFields );
noteField.addEventListener( "input" , typeNote );
// A blur also comes when the window is left, which the field gets no change for.
noteField.addEventListener( "blur" , saveNotes );
titleField.addEventListener( "keydown" , ( event ) => {
	// Enter also ends a word that an input method is still putting together.
	if ( event.key !== "Enter" || event.isComposing ) return;
	event.preventDefault();
	panel.close();
} );
byId( "panel-done" ).addEventListener( "change" , ( event ) => change( open , { done: event.target.checked } ) );
byId( "panel-list" ).addEventListener( "change" , ( event ) => move( open , event.target.value , cardsIn( event.target.value ).length ) );
byId( "panel-delete" ).addEventListener( "click" , () => {
	const id = open;
	// The card the focus goes to when this one is gone.
	const face = faces.get( id );
	const list = lists.find( ( { box } ) => box === face?.parentElement );
	const next = face?.nextElementSibling ?? face?.previousElementSibling;
	const target = next?.querySelector( ".face-title" ) ?? list?.field;
	panel.close();
	remove( id );
	// Focusing at once breaks the next press in Safari.
	requestAnimationFrame( () => target?.focus() );
} );

// Start

// getBoard gives the board, and makes it at the first visit.
async function getBoard() {
	const get = async () => ( await host.docs.get( "boards" , BOARD ) ).data;
	try {
		return await get();
	} catch ( error ) {
		if ( error.code !== "not_found" ) throw error;
	}
	const names = [ "todo" , "doing" , "done" ];
	const board = {
		lists: Object.fromEntries( names.map( ( id , index ) => [ id , { name: host.text( `board.${id}` ) , order: ( index + 1 ) * STEP } ] ) ),
	};
	try {
		await host.docs.create( "boards" , board , { id: BOARD } );
	} catch ( error ) {
		// Before the first visit there was none, and nothing can be made in the past.
		if ( error.code === "in_the_past" ) return board;
		if ( error.code !== "id_taken" ) throw error;
		try {
			// Another tab was faster.
			return await get();
		} catch ( error ) {
			if ( error.code !== "not_found" ) throw error;
			// An undo of the first visit deleted it.
			await host.docs.restore( "boards" , BOARD );
			return get();
		}
	}
	return board;
}

function drawBoard( board ) {
	lists = Object.entries( board.lists )
		.sort( ( [ , a ] , [ , b ] ) => a.order - b.order )
		.map( ( [ id , { name } ] ) => makeList( id , name ) );
	byId( "lists" ).replaceChildren( ...lists.map( ( list ) => list.section ) );
	byId( "panel-list" ).replaceChildren( ...lists.map( ( { id , name } ) => new Option( name , id ) ) );
}

// start also runs again after it failed.
async function start() {
	if ( lists.length > 0 ) return refresh();
	board.state = "loading";
	try {
		const [ data , docs ] = await Promise.all( [ getBoard() , host.docs.list( "cards" ) ] );
		// A second start was faster.
		if ( lists.length > 0 ) return;
		drawBoard( data );
		takeCards( docs );
		board.state = "";
		showView( host.view );
		document.documentElement.dataset.started = "yes";
	} catch ( error ) {
		board.fail( error );
	}
}

await host.ready;
searchField.placeholder = host.text( "search.field" );
searchField.setAttribute( "aria-label" , host.text( "search.field" ) );
byId( "search-empty" ).setAttribute( "aria-label" , host.text( "search.empty" ) );
host.on( "view" , ( view ) => { if ( lists.length > 0 ) showView( view ); } );
host.onChange( refresh );
board.addEventListener( "retry" , start );
// The host does not tell a page yet when a doc changes.
document.addEventListener( "visibilitychange" , () => {
	if ( document.hidden ) saveNotes();
	else start();
} );
// Leaving the page is not always a blur.
addEventListener( "pagehide" , saveNotes );
await start();

// The list of the card with the focus gets the new one, or else the one that is seen first.
function addHere() {
	const face = focusedFace();
	( lists.find( ( { box } ) => face && box.contains( face ) ) ?? ( lists.length > 0 ? nearestList() : null ) )?.field.focus();
}

const SHORTCUTS = {
	add: [ "n" , addHere ],
	search: [ "/" , () => searchField.focus() ],
	up: [ "Shift+ArrowUp" , () => step( { by: -1 } ) ],
	down: [ "Shift+ArrowDown" , () => step( { by: 1 } ) ],
	left: [ "Shift+ArrowLeft" , () => step( { aside: -1 } ) ],
	right: [ "Shift+ArrowRight" , () => step( { aside: 1 } ) ],
};
for ( const [ id , [ keys , run ] ] of Object.entries( SHORTCUTS ) ) await host.shortcuts.add( { id , keys , run } );
