// Boards with three lists each. A board and each card are docs, and every change is written
// straight to them. Only sorting a list is left to a lambda. A card says which board it is on
// with its field board, and one without it is on the first board, which is the one from the
// time when there was only one. A board that is shared has a group of its own, and the board and
// its cards are saved under it.
//
// Boards of an instance that is linked with this one are here too. The first board has the same ID in
// every instance, so that of another one is known here by its instance as well.

import { dayOf , follow , isLate , showDay , timeOf } from "./reminders.js";

const FIRST = "main";

// Between two cards there is room for many moves before their numbers are too
// close to put another one in the middle. Those of cards that a lambda added are the time in
// milliseconds, where a number has room for only a few places after the point.
const STEP = 1024;
const CLOSEST = 0.001;

// The most changes in one batch, and how many docs go under a group in one call.
const BATCH = 500;
const CHUNK = 200;

// The addresses: the first board is the page itself.
const CARD = /^\/card\/([^/]+)$/;
const BOARD = /^\/board\/([^/]+)$/;

// The longest name of a board. A group has the same one.
const NAME = 100;

const byId = ( id ) => document.getElementById( id );
const panel = byId( "panel" );
const message = byId( "message" );
const board = byId( "board" );
const titleField = byId( "panel-title" );
const noteField = byId( "panel-note" );

// The boards by ID, each with what its doc holds, and what the host says of it.
let boards = new Map();
// The ID of the board that is shown, or null.
let current = null;
// The cards of all boards by ID, each with what its doc holds, and who made and changed it.
let cards = new Map();
let marks = new Map();
// The lists of the board that is shown, in order, each with its elements, and the text that
// they were drawn from.
let lists = [];
let drawn = "";
// Whether the page has read everything once.
let started = false;
// The element of each card, which stays the same so that it keeps the focus.
const faces = new Map();
// The ID of the card in the panel, or null.
let open = null;
// The IDs of the cards that a search found, or null without one.
let found = null;
// The cards that were added here and could not be saved, by ID. They stay on the board
// until they are saved, or the person deletes them.
const lost = new Map();
// What was typed in the title and the note of a card and is not saved yet, by card and then by
// field: the text, and as base the text that the host had when it was typed. It stays until a
// write of exactly this text went through. What somebody else writes meanwhile is put into it.
const typed = new Map();
// The cards whose texts are being written, and those whose last write failed.
const writing = new Set();
const unwritten = new Set();
// How long after the last key a text is saved, how long before one that failed is tried again,
// and how often it is put together with what others wrote in the same moment.
const QUIET = 500;
const AGAIN = 3000;
const MERGES = 5;
let textTimer = 0;

// Who manages each board that is shared, and the names of the people in its group, with the
// group and the time when they were asked for.
const manages = new Map();
let names = new Map();
let namesOf = null;
let relearn = null;
let learnedAt = 0;
// How far sharing has come, or null when it is not going on.
let sharing = null;

// Texts of a doc can be missing, because any page or lambda can write one.
const titleOf = ( card ) => String( card.title ?? "" );
const noteOf = ( card ) => String( card.note ?? "" );
const orderOf = ( card ) => Number( card.order ) || 0;
const boardOf = ( card ) => typeof card.board === "string" && card.board ? card.board : FIRST;
// The instance of a doc, or null for the one that is open.
const elsewhere = ( doc ) => doc.instance && doc.instance !== host.instance.short_name ? doc.instance : null;
const instanceOf = ( id ) => boards.get( id )?.meta.instance ?? null;
// The ID that a board has here, and the one that it has where it is, with what names that place.
const hereId = ( id , instance ) => instance && id === FIRST ? `${instance}.${FIRST}` : id;
const realId = ( id ) => instanceOf( id ) && id === hereId( FIRST , instanceOf( id ) ) ? FIRST : id;
const naming = ( id ) => instanceOf( id ) ? { instance: instanceOf( id ) } : {};
// takeCard gives what the doc of a card holds, with the board that it is on here.
const takeCard = ( doc ) => elsewhere( doc ) ? { ...doc.data , board: hereId( boardOf( doc.data ) , elsewhere( doc ) ) } : doc.data;
// The account of this person in each other instance.
const accounts = new Map();
const meIn = ( instance ) => instance ? accounts.get( instance ) : host.me.id;
const isOwn = ( id ) => marks.has( id ) && marks.get( id ).owner === meIn( marks.get( id ).instance );
const groupOf = ( id ) => {
	const group = boards.get( id )?.data.group;
	return typeof group === "string" && group ? group : null;
};

// Somebody who may never change anything: a visitor with a link, or a viewer.
const isHard = () => Boolean( host.link ) || [ "viewer" , "visitor" ].includes( host.me.role );
const mayChange = () => current !== null && !isHard() && [ undefined , "change" ].includes( boards.get( current )?.meta.can );
const mayManage = () => current !== null && !isHard() && ( groupOf( current ) === null || manages.get( current ) === true );

const newId = () => Array.from( crypto.getRandomValues( new Uint8Array( 12 ) ) , ( byte ) => byte.toString( 16 ).padStart( 2 , "0" ) ).join( "" );

// The lambda has the same rule for two cards with one number.
function cardsIn( list ) {
	return [ ...cards ]
		.map( ( [ id , card ] ) => ( { id , card } ) )
		.filter( ( one ) => one.card.list === list && boardOf( one.card ) === current )
		.sort( ( a , b ) => orderOf( a.card ) - orderOf( b.card ) || ( a.id < b.id ? -1 : 1 ) );
}

// The boards in order. The first one has no number, and a new one comes after all others.
const sortedBoards = () => [ ...boards ].sort( ( [ a , one ] , [ b , other ] ) => ( Number( one.data.order ) || 0 ) - ( Number( other.data.order ) || 0 ) || ( a < b ? -1 : 1 ) );
// The board that the page opens with is the first one if it is this person's, or else the first
// of theirs. Somebody else's first board can be shared with them, and is not theirs.
const isMine = ( id ) => [ undefined , host.me.id ].includes( boards.get( id )?.meta.owner );
const home = () => homeHere() ?? sortedBoards()[ 0 ]?.[ 0 ] ?? null;
const homeHere = () => {
	const all = sortedBoards().map( ( [ id ] ) => id ).filter( ( id ) => !instanceOf( id ) );
	return boards.has( FIRST ) && isMine( FIRST ) ? FIRST : all.find( isMine ) ?? all[ 0 ] ?? null;
};
const nameOfBoard = ( id ) => String( boards.get( id )?.data.name ?? "" ).trim() || host.text( "board.first_name" );
const viewOfBoard = ( id ) => id === home() ? "/" : `/board/${id}`;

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

// refresh reads the boards and cards again. If something changes here in the meantime, what
// it read is old, and it reads once more when that is over.
async function refresh() {
	stale = true;
	if ( reading ) return;
	reading = true;
	try {
		while ( stale && !isBusy() ) {
			stale = false;
			const before = changes;
			const [ boardDocs , cardDocs ] = await readAll();
			if ( isBusy() || changes !== before ) {
				stale = true;
				continue;
			}
			takeAll( boardDocs , cardDocs );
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

// readAll reads the boards and cards of every instance, and who this person is in the others.
async function readAll() {
	const all = await Promise.all( [ readBoards() , host.docs.list( "cards" , { instance: "*" } ) ] );
	const unknown = new Set( all.flat().map( elsewhere ).filter( ( instance ) => instance && !accounts.has( instance ) ) );
	// Without a connection it is not known, and then nothing there counts as theirs.
	await Promise.all( [ ...unknown ].map( ( instance ) => host.send( "people.me" , { instance } ).then( ( { id } ) => accounts.set( instance , id ) , () => {} ) ) );
	return all;
}

// What a doc of a card or board says besides its data: its rights, who made it, and who
// changed it last and when.
const metaOf = ( doc ) => ( { can: doc.can , owner: doc.owner , by: doc.by , at: doc.changed_at , revision: doc.revision , isShared: Boolean( doc.list ) , instance: elsewhere( doc ) } );

// takeAll shows what was read. It keeps the board that is shown if that is still there.
function takeAll( boardDocs , cardDocs ) {
	boards = new Map( boardDocs.map( ( doc ) => [ hereId( doc.id , elsewhere( doc ) ) , { data: doc.data , meta: metaOf( doc ) } ] ) );
	cards = new Map( cardDocs.map( ( doc ) => [ doc.id , takeCard( doc ) ] ) );
	marks = new Map( cardDocs.map( ( doc ) => [ doc.id , metaOf( doc ) ] ) );
	// A card that is there after all, such as when only the answer was lost, is saved.
	for ( const [ id , card ] of lost ) {
		if ( cards.has( id ) ) lost.delete( id );
		else cards.set( id , card );
	}
	for ( const id of typed.keys() ) if ( cards.has( id ) ) mergeTyped( id );
	const mine = placeOwn();
	const was = current;
	const isGone = current !== null && !boards.has( current );
	if ( isGone ) {
		tell( "board.gone" );
		current = null;
		host.go( "/" , { replace: true } ).catch( () => {} );
	}
	if ( current === null ) {
		const id = isGone ? home() : wanted( host.view );
		if ( !boards.has( id ) ) return missing();
		current = id;
		board.state = "";
	}
	const text = JSON.stringify( boards.get( current ).data.lists ?? {} );
	if ( current !== was || text !== drawn ) drawBoard();
	keepInLists();
	if ( current !== was || groupOf( current ) !== namesOf ) learnGroup();
	draw();
	if ( searchField.value ) search();
	if ( host.isOnline && !isHard() ) putRight( mine );
}

// placeOwn puts cards of this person that name no board on their first one. A lambda that only adds
// cannot know which that is, and `main` can be somebody else's. It gives those cards.
function placeOwn() {
	if ( isHard() || ( boards.has( FIRST ) && isMine( FIRST ) ) || homeHere() === null ) return [];
	const own = [ ...cards ].filter( ( [ id , card ] ) => marks.get( id )?.owner === host.me.id && !card.board );
	for ( const [ , card ] of own ) card.board = homeHere();
	return own.map( ( [ id ] ) => id );
}

// putRight looks after cards of this person that were added without a connection. One whose board
// was shared meanwhile goes into its group. One whose board was deleted meanwhile is on no board,
// so the person is asked. Those that were just placed get their board saved.
function putRight( placed ) {
	const moves = placed.filter( ( id ) => !tried.has( `board ${id}` ) ).slice( 0 , BATCH );
	for ( const id of moves ) tried.add( `board ${id}` );
	if ( moves.length > 0 ) host.docs.batch( moves.map( ( id ) => ( { verb: "docs.set" , input: { collection: "cards" , id , fields: { board: cards.get( id ).board } } } ) ) ).catch( () => {} );
	const own = [ ...cards ].filter( ( [ id ] ) => !lost.has( id ) && isOwn( id ) );
	const alone = own.filter( ( [ id , card ] ) => !marks.get( id ).isShared && !tried.has( id ) && boards.get( boardOf( card ) )?.data.shared === true );
	for ( const group of new Set( alone.map( ( [ , card ] ) => groupOf( boardOf( card ) ) ).filter( Boolean ) ) ) {
		const ids = alone.filter( ( [ , card ] ) => groupOf( boardOf( card ) ) === group ).map( ( [ id ] ) => id ).slice( 0 , CHUNK );
		// Once is enough. What does not work now is tried when the page is opened again.
		for ( const id of ids ) tried.add( id );
		host.docs.putInGroup( "cards" , ids , group ).catch( () => {} );
	}
	const orphans = own.filter( ( [ id , card ] ) => !marks.get( id ).instance && !boards.has( boardOf( card ) ) && boardOf( card ) !== FIRST ).map( ( [ id ] ) => id );
	if ( orphans.length === 0 || orphans.every( ( id ) => tried.has( id ) ) || homeHere() === null ) return;
	for ( const id of orphans ) tried.add( id );
	told = "board.orphans";
	message.show( host.text( "board.orphans" , { count: orphans.length } ) , { button: host.text( "board.take_orphans" ) , run: () => takeOrphans( orphans ) } );
}
// The cards that putRight has looked after.
const tried = new Set();

// takeOrphans puts cards at the end of the first list of this person's own first board.
function takeOrphans( ids ) {
	const to = homeHere();
	const entry = boards.get( to );
	if ( !entry ) return;
	const [ list ] = Object.entries( entry.data.lists ?? {} ).sort( ( [ , a ] , [ , b ] ) => ( Number( a?.order ) || 0 ) - ( Number( b?.order ) || 0 ) )[ 0 ] ?? [ "todo" ];
	let order = Math.max( 0 , ...[ ...cards.values() ].filter( ( card ) => boardOf( card ) === to ).map( orderOf ) );
	const changes = ids.filter( ( id ) => cards.has( id ) ).map( ( id ) => {
		const fields = { board: to , list , order: order += STEP };
		Object.assign( cards.get( id ) , fields );
		return { verb: "docs.set" , input: { collection: "cards" , id , fields } };
	});
	const group = groupOf( to );
	save( async () => {
		for ( let at = 0; at < changes.length; at += BATCH ) await host.docs.batch( changes.slice( at , at + BATCH ) );
		if ( group !== null ) for ( let at = 0; at < ids.length; at += CHUNK ) await host.docs.putInGroup( "cards" , ids.slice( at , at + CHUNK ) , group );
	});
}

// keepInLists puts a card that is in a list that is not there into the first one, or it would be
// lost from sight.
function keepInLists() {
	for ( const card of cards.values() ) {
		if ( boardOf( card ) === current && !lists.some( ( list ) => list.id === card.list ) ) card.list = lists[ 0 ].id;
	}
}

// wanted gives the board that an address is about.
function wanted( view ) {
	const id = view.match( CARD )?.[ 1 ];
	if ( id ) {
		const card = cards.get( id );
		if ( card && boards.has( boardOf( card ) ) ) return boardOf( card );
		return current ?? home();
	}
	return view.match( BOARD )?.[ 1 ] ?? home();
}

// missing says that there is no board to show.
function missing() {
	current = null;
	lists = [];
	drawn = "";
	found = null;
	byId( "lists" ).replaceChildren();
	board.state = "empty";
	updateHead();
}

// readBoards gives the docs of the boards, and makes the first one if there is none.
async function readBoards() {
	const docs = await host.docs.list( "boards" , { instance: "*" } );
	if ( docs.length > 0 || isHard() ) return docs;
	return [ await makeFirst() ];
}

// save writes a change that the board shows already. The changes go one after the
// other, so that a card is there before it is changed. After one that failed,
// those waiting behind it are dropped too, because they may build on it. undo is called
// for a change that was not saved, or dropped.
function save( write , { failed = "message.not_saved" , undo = null } = {} ) {
	// Its Undo would take back this change and not that one.
	if ( told === "message.deleted" || told === "message.board_deleted" ) message.close();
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
	});
	draw();
}

function change( id , fields ) {
	Object.assign( cards.get( id ) , fields );
	// Where a card is has no wrong answer, so nobody is asked about it: the last one counts.
	const options = "order" in fields ? { clash: "last" } : {};
	save( async () => took( id , await host.docs.set( "cards" , id , fields , options ) ) );
}

// took notes the revision that a write of this page made.
function took( id , { revision } ) {
	if ( revision && marks.has( id ) ) marks.get( id ).revision = revision;
}

function add( list , title ) {
	// It may not have the words that are searched for, and would not be seen.
	emptySearch();
	// An ID of its own lets the card be used before the host has answered.
	const id = newId();
	const last = cardsIn( list ).at( -1 );
	const card = { title , note: "" , list , order: last ? orderOf( last.card ) + STEP : STEP , done: false };
	// A card of the first board has no board, as all of those that were made before.
	if ( current !== FIRST ) card.board = current;
	cards.set( id , card );
	create( id , card );
}

// create saves a card that is on the board already. If that fails, the card stays with a
// button to try again, so that what was typed is not lost. On a shared board it goes into the
// group at once.
function create( id , card ) {
	lost.delete( id );
	const data = { ...card };
	const on = boardOf( card );
	const group = groupOf( on );
	if ( realId( on ) === FIRST ) delete data.board;
	save( async () => {
		try {
			await host.docs.create( "cards" , data , { id , ...group && { group } , ...naming( on ) } );
		} catch ( error ) {
			// Only the answer was lost before.
			if ( error.code !== "id_taken" ) throw error;
		}
		tellUnsaved();
	} , { undo: () => {
		lost.set( id , card );
		tellUnsaved();
		draw();
	}});
}

// tellUnsaved lets the host know whether there is something that only this page has.
function tellUnsaved() {
	host.unsaved( lost.size > 0 || typed.size > 0 );
}

// remove deletes a card. The host keeps it, so nobody is asked first, and Undo brings it back.
function remove( id ) {
	cards.delete( id );
	typed.delete( id );
	unwritten.delete( id );
	// It was never saved, so there is nothing to delete.
	const wasLost = lost.delete( id );
	tellUnsaved();
	if ( wasLost ) return draw();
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
	});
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
	});
	save( async () => {
		for ( let at = 0; at < writes.length; at += BATCH ) await host.docs.batch( writes.slice( at , at + BATCH ) , { clash: "last" } );
	});
}

// sort leaves the cards of one list of this board to the lambda, which gets only those.
function sort( list , by ) {
	if ( !host.isOnline ) return tell( "message.sort_needs_connection" );
	const id = realId( current );
	const where = naming( current );
	save( async () => {
		const here = id === FIRST ? { or: [ { field: "board" , op: "is" , value: FIRST } , { field: "board" , op: "is_missing" } ] } : { field: "board" , op: "is" , value: id };
		const docs = [ { collection: "cards" , where: { and: [ { field: "list" , op: "is" , value: list } , here ] } , change: true , ...where } ];
		await host.call( "lambdas/sort-list" , { list , by , board: id } , { docs } );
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
});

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
		if ( !title || !mayChange() ) return;
		add( id , title );
		box.scrollTop = box.scrollHeight;
	});

	box.dataset.list = id;
	box.setAttribute( "aria-label" , name );
	box.addEventListener( "move" , ( event ) => {
		const { item , to , before } = event.detail;
		// Between two cards that a search shows there can be others.
		if ( searchField.value.trim() || !mayChange() ) return event.preventDefault();
		const others = to.items.filter( ( other ) => other !== item );
		move( item.dataset.card , to.dataset.list , before ? others.indexOf( before ) : others.length );
	});
	return { id , name , section , box , field , count: find( ".list-count" ) };
}

// What was read during a drag is drawn after it.
for ( const end of [ "pointerup" , "pointercancel" , "blur" ] ) addEventListener( end , () => setTimeout( () => { if ( stale ) refresh(); } ) );

function makeFace( id ) {
	const face = byId( "card-template" ).content.cloneNode( true ).firstElementChild;
	face.dataset.card = id;
	face.querySelector( ".face-tick" ).addEventListener( "click" , () => { if ( mayChange() ) change( id , { done: !cards.get( id ).done } ); } );
	face.querySelector( ".face-title" ).addEventListener( "click" , () => showView( viewOf( id ) ) );
	face.querySelector( ".face-retry" ).addEventListener( "click" , () => { if ( lost.has( id ) ) create( id , cards.get( id ) ); else saveTexts(); } );
	return face;
}

// The card that has the focus, or null.
const focusedFace = () => document.activeElement?.closest( ".face" ) ?? null;

// step moves the card with the focus by one place, or to the end of a list beside its own. The
// same button in it keeps the focus.
function step( { by = 0 , aside = 0 } ) {
	const face = focusedFace();
	if ( !face || found || !mayChange() ) return;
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
	const due = face.querySelector( ".face-due" );
	due.hidden = dayOf( card ) === null;
	if ( !due.hidden ) {
		const late = isLate( card );
		due.classList.toggle( "is-late" , late );
		const day = showDay( card );
		due.querySelector( "span" ).textContent = day;
		due.setAttribute( "aria-label" , host.text( late ? "due.was" : "due.is" , { day } ) );
	}
	face.querySelector( ".face-retry" ).hidden = !isLost;
	const tick = face.querySelector( ".face-tick" );
	tick.disabled = !mayChange();
	tick.setAttribute( "aria-pressed" , String( done ) );
	tick.setAttribute( "aria-label" , host.text( "card.tick" , { title } ) );
	tick.firstElementChild.className = done ? "bi bi-check-circle-fill" : "bi bi-circle";
	return face;
}

// put puts the cards into a list in their order. Only those that are in another place are
// moved, so that the list keeps where it was scrolled to, and most of the cards keep the focus.
function put( box , wanted ) {
	if ( box.items.length === 0 ) return box.replaceChildren( ...wanted );
	// What is there is read once, and kept in step with what is moved.
	const now = [ ...box.items ];
	wanted.forEach( ( face , at ) => {
		if ( now[ at ] === face ) return;
		box.insertBefore( face , now[ at ] ?? null );
		const was = now.indexOf( face , at + 1 );
		if ( was !== -1 ) now.splice( was , 1 );
		now.splice( at , 0 , face );
	});
	for ( const extra of now.slice( wanted.length ) ) extra.remove();
}

function draw() {
	const shows = ( { id } ) => !found || found.has( id );
	const focused = document.activeElement;
	const may = mayChange();
	// Where the focus goes if somebody else deletes the card that has it.
	const face = focusedFace();
	const near = face && [ face.nextElementSibling , face.previousElementSibling ].filter( Boolean );
	const list = face && lists.find( ( { box } ) => box.contains( face ) );
	let count = 0;
	for ( const list of lists ) {
		const wanted = cardsIn( list.id ).filter( shows ).map( ( { id , card } ) => drawFace( id , card ) );
		count += wanted.length;
		list.count.textContent = wanted.length;
		const there = list.box.items;
		const same = there.length === wanted.length && wanted.every( ( face , index ) => face === there[ index ] );
		if ( !same ) put( list.box , wanted );
	}
	// A card that is in another place now, such as after an undo, keeps the focus.
	if ( focused !== document.activeElement && focused?.closest( ".face" ) && focused.isConnected ) focused.focus();
	else if ( face && !face.isConnected && open === null ) ( near.find( ( one ) => one.isConnected )?.querySelector( ".face-title" ) ?? list?.field )?.focus();
	// A card can be moved only while all of them are there, or it would land between two that are
	// not next to each other.
	for ( const { box } of lists ) box.toggleAttribute( "disabled" , found !== null || !may );
	byId( "lists" ).classList.toggle( "is-read-only" , !may );
	byId( "search-empty" ).hidden = found === null;
	const says = found ? host.text( "search.found" , { count } ) : "";
	if ( byId( "search-found" ).textContent !== says ) byId( "search-found" ).textContent = says;
	for ( const id of faces.keys() ) if ( !cards.has( id ) ) faces.delete( id );
	updateHead();
	if ( open !== null ) fillPanel();
	if ( started && !isHard() ) remind();
}

// Panel

// placeIn gives where a place in a text is after somebody else changed something in it. What is
// the same at the end of both texts stays the same distance from the end.
function placeIn( was , place , now ) {
	let same = 0;
	while ( same < place && was[ same ] === now[ same ] ) same++;
	if ( same === place ) return place;
	let left = 0;
	while ( left < was.length - same && left < now.length - same && was.at( -1 - left ) === now.at( -1 - left ) ) left++;
	return was.length - place <= left ? now.length - ( was.length - place ) : Math.min( place , now.length );
}

function fillPanel() {
	const card = cards.get( open );
	byId( "panel-card" ).hidden = !card;
	byId( "panel-missing" ).hidden = Boolean( card );
	if ( !card ) return showTyped();
	for ( const [ field , value ] of [ [ titleField , titleOf( card ) ] , [ noteField , noteOf( card ) ] ] ) {
		// A title that is being typed can be empty for a while, or end with a space.
		if ( field === titleField && field === document.activeElement && ( cleanTitle( field.value ) === "" || cleanTitle( field.value ) === value ) ) continue;
		if ( field.value !== value ) {
			// What somebody else changed meanwhile is put in, and the cursor stays where it was.
			const at = field === document.activeElement ? [ field.selectionStart , field.selectionEnd ] : null;
			const was = field.value;
			field.value = value;
			if ( at ) field.setSelectionRange( ...at.map( ( place ) => placeIn( was , place , value ) ) );
		}
	}
	const may = mayChange();
	titleField.readOnly = !may;
	noteField.readOnly = !may;
	byId( "panel-list" ).value = card.list;
	byId( "panel-list" ).disabled = !may;
	byId( "panel-done" ).checked = Boolean( card.done );
	byId( "panel-done" ).disabled = !may;
	fillDue( card , may );
	// An element with a text of the host is shown or hidden by the host, so the box is.
	byId( "panel-delete-box" ).hidden = !may;
	showWho();
}

const dueDay = byId( "panel-due" );
const dueTime = byId( "panel-time" );
const dueNames = byId( "panel-names" );

function fillDue( card , may ) {
	const day = dayOf( card );
	// What is being typed there is not a day yet.
	if ( dueDay !== document.activeElement ) dueDay.value = day ?? "";
	if ( dueTime !== document.activeElement ) dueTime.value = timeOf( card ) ?? "";
	dueDay.disabled = !may;
	dueTime.disabled = !may || day === null;
	byId( "panel-due-remove" ).hidden = !may || day === null;
	byId( "panel-names-box" ).hidden = !may || day === null;
	dueNames.checked = boards.get( current )?.data.names_in_reminders === true;
}

// setDue takes a day and a time. The reminder is for whoever set them last.
function setDue( due , time ) {
	const card = cards.get( open );
	if ( !card || !mayChange() ) return;
	if ( due === dayOf( card ) && time === timeOf( card ) ) return;
	change( open , { due , due_time: due === null ? null : time , due_by: due === null ? null : meIn( instanceOf( current ) ) ?? null } );
}

// The names of cards are for the devices only, unless the person says otherwise for the board.
function setNames( isNamed ) {
	const id = current;
	if ( !mayChange() ) return;
	boards.get( id ).data.names_in_reminders = isNamed;
	save( () => host.docs.set( "boards" , realId( id ) , { names_in_reminders: isNamed } , naming( id ) ) );
}

// The reminders of this person: for the cards whose day they set, on boards that are there.
const remind = follow( async () => {
	await queue;
	if ( !started || stale || !host.isOnline ) return null;
	const isMine = ( id , card ) => {
		const me = meIn( instanceOf( boardOf( card ) ) );
		return !lost.has( id ) && boards.has( boardOf( card ) ) && me !== undefined && ( card.due_by ?? marks.get( id )?.owner ?? me ) === me;
	};
	return { cards , isMine , instances: [ ...accounts.keys() ] , instanceOf: ( card ) => instanceOf( boardOf( card ) ) , mayName: ( card ) => boards.get( boardOf( card ) )?.data.names_in_reminders === true };
});

// showWho says quietly who made the card and who changed it last, on a board that is shared.
function showWho() {
	const who = byId( "panel-who" );
	const mark = marks.get( open );
	const lines = [];
	if ( mark && groupOf( current ) !== null && !host.link ) {
		const nameOf = ( account ) => account === meIn( instanceOf( current ) ) ? host.text( "who.you" ) : names.get( account );
		const [ maker , changer ] = [ mark.owner , mark.by ].map( ( account ) => account ? nameOf( account ) : undefined );
		if ( maker ) lines.push( host.text( "who.made" , { name: maker } ) );
		if ( changer && mark.at ) {
			const time = new Date( mark.at ).toLocaleString( undefined , { dateStyle: "medium" , timeStyle: "short" , timeZone: host.me.time_zone } );
			lines.push( host.text( "who.changed" , { name: changer , time } ) );
		}
		// Somebody who came to the group after the names were asked for. They are asked for again,
		// but not more often than every few seconds.
		const unknown = [ mark.owner , mark.by ].some( ( account ) => account && !nameOf( account ) );
		if ( unknown && relearn === null ) {
			relearn = setTimeout( () => {
				relearn = null;
				namesOf = null;
				learnGroup();
			} , Math.max( 0 , 3000 - ( Date.now() - learnedAt ) ) );
		}
	}
	who.hidden = lines.length === 0;
	if ( who.textContent !== lines.join( "" ) ) who.replaceChildren( ...lines.map( ( line ) => Object.assign( document.createElement( "span" ) , { textContent: line } ) ) );
}

// showTyped shows what somebody typed in a card that is not there any more, so that they can copy it.
function showTyped() {
	const texts = Object.values( typed.get( open ) ?? {} ).map( ( { text } ) => text ).filter( Boolean );
	byId( "panel-typed" ).hidden = texts.length === 0;
	byId( "panel-typed-text" ).value = texts.join( "\n\n" );
}

byId( "panel-typed-copy" ).addEventListener( "click" , () => copyFrom( byId( "panel-typed-text" ) , "panel.copied" ) );

// Pasted text can have more than one line.
const cleanTitle = ( text ) => text.trim().replace( /\s*\n\s*/g , " " );

// typeText takes a text as it is typed, and saves it when typing stops.
function typeText( name , text ) {
	const card = cards.get( open );
	if ( !card || !mayChange() ) return;
	const all = typed.get( open ) ?? {};
	const base = all[ name ]?.base ?? String( card[ name ] ?? "" );
	// A card without a title could not be opened again, so an empty one is not saved.
	if ( name === "title" && text === "" ) {
		delete all.title;
		card.title = base;
	} else {
		all[ name ] = { text , base };
		card[ name ] = text;
	}
	if ( Object.keys( all ).length > 0 ) typed.set( open , all );
	else typed.delete( open );
	tellUnsaved();
	clearTimeout( textTimer );
	textTimer = setTimeout( saveTexts , QUIET );
	showTextState();
}

// mergeTyped puts what somebody else wrote into what is typed here and not saved, and shows that.
function mergeTyped( id ) {
	const card = cards.get( id );
	for ( const [ name , one ] of Object.entries( typed.get( id ) ?? {} ) ) {
		const theirs = String( card[ name ] ?? "" );
		// What this page itself wrote last is no text of somebody else.
		if ( theirs !== one.base && theirs !== one.sent ) one.text = host.mergeText( one.base , one.text , theirs );
		one.base = theirs;
		card[ name ] = one.text;
	}
}

// saveTexts writes every text that was typed and is not saved.
function saveTexts() {
	clearTimeout( textTimer );
	for ( const id of [ ...typed.keys() ] ) {
		if ( cards.has( id ) ) writeTexts( id );
		else if ( id !== open ) lose( id );
	}
}

// writeTexts never has two writes of one card at once. If more was typed while one went on, the
// text that is there at its end is written next, so the last one wins.
function writeTexts( id ) {
	if ( writing.has( id ) ) return;
	writing.add( id );
	save( async () => {
		let isAgain = false;
		try {
			await sendTexts( id );
			unwritten.delete( id );
			isAgain = typed.has( id );
		} catch ( error ) {
			// There is no card to write it to any more.
			if ( error.code === "not_found" ) lose( id );
			else {
				unwritten.add( id );
				textTimer = setTimeout( saveTexts , AGAIN );
			}
		}
		writing.delete( id );
		if ( isAgain ) writeTexts( id );
		tellUnsaved();
		showTextState();
	} , { undo: () => {
		// A change before this one failed, so it was dropped and not tried.
		writing.delete( id );
		unwritten.add( id );
		textTimer = setTimeout( saveTexts , AGAIN );
		showTextState();
	}});
}

// sendTexts writes what is typed in a card now. With the host there, that only works if nobody
// else changed the card since it was read. Otherwise it is read again and both texts are kept.
async function sendTexts( id ) {
	for ( let left = MERGES; ; left-- ) {
		const all = typed.get( id );
		if ( !all ) return;
		const fields = Object.fromEntries( Object.entries( all ).map( ( [ name , { text } ] ) => [ name , text ] ) );
		const revision = marks.get( id )?.revision;
		for ( const one of Object.values( all ) ) one.sent = one.text;
		try {
			took( id , await host.docs.set( "cards" , id , fields , host.isOnline && revision ? { base_revision: revision } : {} ) );
		} catch ( error ) {
			if ( error.code !== "changed" || left <= 1 ) throw error;
			const { items: [ doc ] } = await host.docs.get( "cards" , [ id ] );
			if ( !doc || !cards.has( id ) ) throw Object.assign( new Error( "The card is gone." ) , { code: "not_found" } );
			for ( const one of Object.values( all ) ) delete one.sent;
			Object.assign( cards.get( id ) , takeCard( doc ) );
			marks.set( id , metaOf( doc ) );
			mergeTyped( id );
			draw();
			continue;
		}
		// Only what was typed since is left.
		for ( const [ name , text ] of Object.entries( fields ) ) {
			if ( all[ name ]?.text === text ) delete all[ name ];
			else if ( all[ name ] ) Object.assign( all[ name ] , { base: text } );
		}
		if ( Object.keys( all ).length === 0 && typed.get( id ) === all ) typed.delete( id );
		return;
	}
}

// lose keeps what was typed in a card that is gone. The open panel shows it, and without that a
// message leads to it.
function lose( id ) {
	unwritten.delete( id );
	cards.delete( id );
	stale = true;
	if ( open === id ) return draw();
	const text = Object.values( typed.get( id ) ?? {} ).map( ( one ) => one.text ).filter( Boolean ).join( "\n\n" );
	typed.delete( id );
	tellUnsaved();
	if ( text ) tell( "message.card_gone" , "panel.copy" , () => navigator.clipboard.writeText( text ).catch( () => {} ) );
}

// showTextState says that a text is not saved, beside it while the card is open, and on each card.
function showTextState() {
	const all = open !== null && unwritten.has( open ) ? typed.get( open ) ?? {} : {};
	for ( const name of [ "title" , "note" ] ) {
		const text = all[ name ] ? host.text( "panel.text_failed" ) : "";
		const field = byId( `panel-${name}-field` );
		if ( field.error === text ) continue;
		field.error = text;
		if ( text ) host.announce( text ).catch( () => {} );
	}
	for ( const [ id , card ] of cards ) if ( unwritten.has( id ) !== faces.get( id )?.classList.contains( "is-lost" ) ) drawFace( id , card );
}

const viewOf = ( id ) => `/card/${id}`;

// showView shows what an address is about: a board, or the panel of a card, which is on a board.
// Closing the panel is up to the panel.
function showView( view ) {
	const id = view.match( CARD )?.[ 1 ] ?? null;
	const at = wanted( view );
	if ( at !== current ) {
		if ( !boards.has( at ) ) return missing();
		selectBoard( at );
	}
	if ( id === null || id === open ) return;
	// Where it goes back to if it was opened by its address.
	panel.setAttribute( "home" , viewOfBoard( current ) );
	// One that is open is closed by this, and what was typed in it is saved.
	panel.show( view );
	open = id;
	fillPanel();
	showTextState();
}

panel.addEventListener( "close" , () => {
	const id = open;
	saveTexts();
	// It could be copied until now.
	if ( !cards.has( id ) ) typed.delete( id );
	tellUnsaved();
	open = null;
	showTextState();
	// Safari gives a button no focus when it is pressed, so the panel does not know it.
	faces.get( id )?.querySelector( ".face-title" ).focus();
});

titleField.addEventListener( "input" , () => typeText( "title" , cleanTitle( titleField.value ) ) );
noteField.addEventListener( "input" , () => typeText( "note" , noteField.value ) );
// A blur also comes when the window is left, which the field gets no change for.
noteField.addEventListener( "blur" , saveTexts );
titleField.addEventListener( "blur" , () => {
	saveTexts();
	// What is left there can be empty, or have spaces around it.
	if ( cards.has( open ) ) titleField.value = titleOf( cards.get( open ) );
});
titleField.addEventListener( "keydown" , ( event ) => {
	// Enter also ends a word that an input method is still putting together.
	if ( event.key !== "Enter" || event.isComposing ) return;
	event.preventDefault();
	panel.close();
});
byId( "panel-done" ).addEventListener( "change" , ( event ) => { if ( mayChange() ) change( open , { done: event.target.checked } ); } );
dueDay.addEventListener( "change" , () => { if ( dueDay.value || !dueDay.validity.badInput ) setDue( dueDay.value || null , dueTime.value || null ); } );
dueTime.addEventListener( "change" , () => { if ( dueDay.value ) setDue( dueDay.value , dueTime.value || null ); } );
dueNames.addEventListener( "change" , () => setNames( dueNames.checked ) );
byId( "panel-due-remove" ).addEventListener( "click" , () => {
	setDue( null , null );
	dueDay.focus();
});
byId( "panel-list" ).addEventListener( "change" , ( event ) => { if ( mayChange() ) move( open , event.target.value , cardsIn( event.target.value ).length ); } );
byId( "panel-delete" ).addEventListener( "click" , () => {
	if ( !mayChange() ) return;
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
});

// The boards

// newLists gives the lists that a new board starts with.
function newLists() {
	const ids = [ "todo" , "doing" , "done" ];
	return Object.fromEntries( ids.map( ( id , index ) => [ id , { name: host.text( `board.${id}` ) , order: ( index + 1 ) * STEP } ] ) );
}

// makeFirst makes the first board at the first visit, and gives its doc. The ID of the first board is
// taken in the whole instance, so somebody who comes after another person has one of another ID.
async function makeFirst() {
	const get = () => host.docs.get( "boards" , FIRST );
	const first = { id: FIRST , data: { lists: newLists() } };
	try {
		return await get();
	} catch ( error ) {
		if ( error.code !== "not_found" ) throw error;
	}
	try {
		await host.docs.create( "boards" , first.data , { id: FIRST } );
	} catch ( error ) {
		// Before the first visit there was none, and nothing can be made in the past.
		if ( error.code === "in_the_past" ) return first;
		if ( error.code !== "id_taken" ) throw error;
		try {
			// Another tab was faster.
			return await get();
		} catch ( error ) {
			if ( error.code !== "not_found" ) throw error;
		}
		try {
			// An undo of the first visit deleted it.
			await host.docs.restore( "boards" , FIRST );
			return await get();
		} catch ( error ) {
			if ( error.code !== "not_found" ) throw error;
		}
		// It is somebody else's.
		const own = { id: newId() , data: first.data };
		await host.docs.create( "boards" , own.data , { id: own.id } );
		return own;
	}
	return first;
}

function drawBoard() {
	const { lists: given = {} } = boards.get( current ).data;
	drawn = JSON.stringify( given );
	lists = Object.entries( given )
		.sort( ( [ , a ] , [ , b ] ) => ( Number( a?.order ) || 0 ) - ( Number( b?.order ) || 0 ) )
		.map( ( [ id , one ] ) => makeList( id , String( one?.name ?? id ) ) );
	// A board with no lists would have nowhere to put a card.
	if ( lists.length === 0 ) lists = [ makeList( "todo" , host.text( "board.todo" ) ) ];
	byId( "lists" ).replaceChildren( ...lists.map( ( list ) => list.section ) );
	byId( "panel-list" ).replaceChildren( ...lists.map( ( { id , name } ) => new Option( name , id ) ) );
}

// selectBoard shows another board.
function selectBoard( id ) {
	if ( id === current ) return;
	if ( searchField.value ) {
		searchField.value = "";
		found = null;
		searches++;
	}
	current = id;
	board.state = "";
	drawBoard();
	keepInLists();
	learnGroup();
	draw();
}

const accessOf = ( id ) => host.send( "docs.access" , { collection: "boards" , id: realId( id ) , ...naming( id ) } );

// learnGroup asks who manages the board that is shown and who is in its group, if it has one.
async function learnGroup() {
	const id = current;
	const group = groupOf( id );
	namesOf = group;
	learnedAt = Date.now();
	if ( group === null || isHard() ) return;
	try {
		const [ access , members ] = await Promise.all( [ accessOf( id ) , host.groups.members( group ) ] );
		manages.set( id , access.manages === true );
		names = new Map( members.filter( ( one ) => one.account ).map( ( one ) => [ one.account , one.name ] ) );
	} catch {
		// Without it the buttons for managing stay away, and nobody is named.
		if ( id === current ) namesOf = undefined;
		return;
	}
	if ( id === current ) draw();
}

// updateHead shows the name of the board and what can be done with it.
function updateHead() {
	const entry = boards.get( current );
	const group = groupOf( current );
	const name = entry ? nameOfBoard( current ) : host.text( "board.first_name" );
	byId( "board-name" ).textContent = name;
	byId( "board-button" ).setAttribute( "aria-label" , host.text( "board.button" , { name } ) );
	byId( "board-menu" ).hidden = !entry;
	byId( "search" ).hidden = !entry;
	const readOnly = byId( "read-only" );
	if ( !readOnly.textContent ) readOnly.textContent = host.text( "share.read_only" );
	readOnly.hidden = !entry || mayChange();
	const here = byId( "here" );
	// Setting the same group again would make the piece listen again, so it is set only when it changes.
	const wantedGroup = group && !isHard() ? group : null;
	if ( here.getAttribute( "group" ) !== wantedGroup ) {
		if ( wantedGroup ) here.setAttribute( "group" , wantedGroup );
		else here.removeAttribute( "group" );
	}
	byId( "people-button" ).hidden = !group || isHard();
	const isDone = entry?.data.shared === true;
	const share = byId( "share-button" );
	share.hidden = !entry || !mayManage() || instanceOf( current ) !== null || ( group !== null && isDone );
	share.disabled = sharing !== null;
	const text = sharing ? host.text( "share.working" , sharing ) : host.text( group ? "share.finish" : "share.share" );
	if ( byId( "share-text" ).textContent !== text ) byId( "share-text" ).textContent = text;
	byId( "link-button" ).hidden = !group || !isDone || !mayManage();
	if ( byId( "board-menu" ).isOpen ) fillMenu();
}

// fillMenu fills the list of boards when the menu opens, and again if something else belongs in it
// while it is open, such as a board that somebody just shared.
function fillMenu() {
	const item = ( key , text , run , { icon , isHere = false } = {} ) => {
		const button = document.createElement( "button" );
		button.type = "button";
		button.dataset.key = key;
		// The piece does this too, but only when it opens.
		button.setAttribute( "role" , "menuitem" );
		button.tabIndex = -1;
		const mark = ( name ) => Object.assign( document.createElement( "i" ) , { className: `bi bi-${name}` } );
		if ( icon ) button.append( mark( icon ) );
		button.append( Object.assign( document.createElement( "span" ) , { textContent: text } ) );
		if ( isHere ) {
			button.setAttribute( "aria-current" , "true" );
			button.append( mark( "check2" ) );
		}
		for ( const one of button.querySelectorAll( "i" ) ) one.setAttribute( "aria-hidden" , "true" );
		button.addEventListener( "click" , run );
		return button;
	};
	// With boards of more than one instance, each says where it is.
	const isLinked = [ ...boards.keys() ].some( instanceOf );
	const fullName = ( id ) => isLinked ? host.text( "board.in" , { name: nameOfBoard( id ) , instance: instanceOf( id ) ?? host.instance.short_name } ) : nameOfBoard( id );
	const items = sortedBoards().map( ( [ id ] ) => item( id , fullName( id ) , () => switchTo( id ) , { isHere: id === current } ) );
	if ( !isHard() ) items.push( item( "new" , host.text( "board.new" ) , newBoard , { icon: "plus-lg" } ) );
	if ( mayChange() ) items.push( item( "rename" , host.text( "board.rename" ) , renameBoard , { icon: "pencil" } ) );
	if ( mayManage() && boards.size > 1 ) items.push( item( "delete" , host.text( "board.delete" ) , deleteBoard , { icon: "trash" } ) );
	const list = byId( "board-list" );
	const there = [ ...list.children ];
	if ( there.length === items.length && items.every( ( one , at ) => one.isEqualNode( there[ at ] ) ) ) return;
	const key = list.contains( document.activeElement ) ? document.activeElement.dataset.key : null;
	list.replaceChildren( ...items );
	if ( key !== null ) ( items.find( ( one ) => one.dataset.key === key ) ?? items[ 0 ] )?.focus();
}

byId( "board-menu" ).addEventListener( "open" , fillMenu );

// switchTo goes to another board, as a step that Back leads out of.
async function switchTo( id ) {
	if ( id === current ) return;
	await host.go( viewOfBoard( id ) );
	showView( host.view );
}

// askName gives the name that a person typed in a dialog, cleaned up, or nothing.
async function askName( question , yes , value = "" ) {
	const text = await host.askText( host.text( question ) , { yes: host.text( yes ) , no: host.text( "board.no" ) , value } );
	return [ ...String( text ?? "" ).trim().replace( /\s+/g , " " ) ].slice( 0 , NAME ).join( "" );
}

async function newBoard() {
	const name = await askName( "board.new_question" , "board.new_yes" );
	if ( !name ) return;
	const id = newId();
	const order = Math.max( 0 , ...[ ...boards.values() ].map( ( { data } ) => Number( data.order ) || 0 ) ) + STEP;
	const data = { name , lists: newLists() , order };
	boards.set( id , { data , meta: {} } );
	save( () => host.docs.create( "boards" , data , { id } ) , { undo: () => {
		boards.delete( id );
		if ( current === id ) host.go( "/" ).then( () => showView( host.view ) ).catch( () => {} );
	}});
	await switchTo( id );
}

async function renameBoard() {
	const id = current;
	const entry = boards.get( id );
	const name = await askName( "board.rename_question" , "board.rename_yes" , nameOfBoard( id ) );
	if ( !name || name === nameOfBoard( id ) || !boards.has( id ) ) return;
	entry.data.name = name;
	draw();
	const group = groupOf( id );
	save( async () => {
		await host.docs.set( "boards" , realId( id ) , { name } , naming( id ) );
		// The group has the name of the board, if this person may change it.
		if ( group !== null && manages.get( id ) ) await host.groups.rename( group , name ).catch( () => {} );
	});
}

// deleteBoard deletes a board with its cards as one step, which Undo takes back.
async function deleteBoard() {
	const id = current;
	const name = nameOfBoard( id );
	const isSure = await host.ask( host.text( "board.delete_question" , { name } ) , { yes: host.text( "board.delete_yes" ) , no: host.text( "board.delete_no" ) } );
	if ( !isSure || !boards.has( id ) || boards.size < 2 ) return;
	const ids = [];
	for ( const [ card , data ] of [ ...cards ] ) {
		if ( boardOf( data ) !== id ) continue;
		if ( !lost.has( card ) ) ids.push( card );
		cards.delete( card );
		typed.delete( card );
		unwritten.delete( card );
		lost.delete( card );
	}
	const [ real , where ] = [ realId( id ) , naming( id ) ];
	boards.delete( id );
	let isDeleted = true;
	const write = async () => {
		const deletes = [ ...ids.map( ( card ) => ( { collection: "cards" , id: card , ...where } ) ) , { collection: "boards" , id: real , ...where } ].map( ( input ) => ( { verb: "docs.delete" , input } ) );
		await host.group( host.text( "board.delete_step" , { name } ) , async () => {
			for ( let at = 0; at < deletes.length; at += BATCH ) await host.docs.batch( deletes.slice( at , at + BATCH ) );
		});
	};
	save( write , { undo: () => { isDeleted = false; } } );
	current = null;
	await host.go( "/" , { replace: true } );
	showView( host.view );
	tell( "message.board_deleted" , "message.undo" , async () => {
		await queue;
		if ( isDeleted ) await host.undo();
	});
}

// Sharing

// The groups that were made for a board and are not in its doc yet.
const made = new Map();

// emptyGroup finds a group that sharing made before it was cut off and the page was loaded again:
// one with this name that has nobody else in it and that no board has.
async function emptyGroup( name ) {
	const taken = new Set( [ ...boards.keys() ].map( groupOf ) );
	const all = await host.groups.list();
	return all.find( ( one ) => !elsewhere( one ) && one.name === name && one.manages && one.members === 1 && !one.is_everyone && !taken.has( one.id ) )?.id ?? null;
}

// shareBoard makes a group for the board and puts the board and then its cards into it. Each
// step can be done again, so that pressing the button once more finishes what was cut short.
async function shareBoard() {
	const id = current;
	if ( sharing !== null || !boards.has( id ) || !mayManage() || instanceOf( id ) ) return;
	if ( !host.isOnline ) return tell( "share.needs_connection" );
	if ( groupOf( id ) === null && !await host.ask( host.text( "share.question" , { name: nameOfBoard( id ) } ) , { yes: host.text( "share.yes" ) , no: host.text( "share.no" ) } ) ) return;
	sharing = { done: 0 , total: 0 };
	updateHead();
	try {
		await queue;
		const entry = boards.get( id );
		let group = groupOf( id );
		if ( group === null ) {
			// A group that an earlier try made, if the board was put into it but its ID was lost.
			const { members } = await accessOf( id );
			group = members.find( ( member ) => typeof member.group === "string" )?.group ?? null;
			group ??= made.get( id ) ?? await emptyGroup( nameOfBoard( id ) );
			if ( group === null ) group = ( await host.groups.create( nameOfBoard( id ) ) ).id;
			made.set( id , group );
			try {
				await host.docs.set( "boards" , id , { group } , { waits: false } );
			} catch ( error ) {
				// If it cannot be deleted either, the next try uses it.
				await host.groups.delete( group ).then( () => made.delete( id ) , () => {} );
				throw error;
			}
			entry.data.group = group;
			manages.set( id , true );
		}
		await host.docs.putInGroup( "boards" , [ id ] , group );
		const docs = await host.docs.list( "cards" , { fields: [ "board" ] } );
		const ids = docs.filter( ( doc ) => !elsewhere( doc ) && boardOf( doc.data ) === id && !lost.has( doc.id ) ).map( ( doc ) => doc.id );
		sharing.total = ids.length;
		for ( let at = 0; at < ids.length; at += CHUNK ) {
			updateHead();
			await host.docs.putInGroup( "cards" , ids.slice( at , at + CHUNK ) , group );
			sharing.done = Math.min( ids.length , at + CHUNK );
		}
		await host.docs.set( "boards" , id , { shared: true } , { waits: false } );
		entry.data.shared = true;
		manages.set( id , true );
		tell( "share.done" , "share.people" , openPeople );
	} catch {
		tell( "share.failed" , "message.try_again" , () => { if ( current === id ) shareBoard(); } );
	} finally {
		sharing = null;
		stale = true;
		refresh();
		draw();
	}
}

// openPeople opens the screen of the host for the group of the board.
async function openPeople() {
	const group = groupOf( current );
	if ( group === null ) return;
	byId( "people-button" ).disabled = true;
	try {
		await host.groups.open( group );
	} catch ( error ) {
		await host.say( error.message ).catch( () => {} );
	} finally {
		byId( "people-button" ).disabled = false;
	}
	namesOf = null;
	learnGroup();
}

// viewLink makes a link with which anybody can look at the board and change nothing.
async function viewLink() {
	const group = groupOf( current );
	if ( group === null ) return;
	// The question of the host takes the focus, so the button is remembered to give it back.
	const opener = document.activeElement;
	let address;
	try {
		( { address } = await host.links.make( { group , collections: [ "boards" , "cards" ] , view: instanceOf( current ) ? `/board/${realId( current )}` : viewOfBoard( current ) } ) );
	} catch ( error ) {
		if ( error.code !== "not_allowed" ) tell( "link.failed" );
		return;
	}
	byId( "link-address" ).value = address;
	await byId( "link-dialog" ).show();
	if ( opener?.isConnected ) opener.focus();
}

async function copyFrom( field , said ) {
	field.select();
	try {
		await navigator.clipboard.writeText( field.value );
	} catch {
		document.execCommand( "copy" );
	}
	host.announce( host.text( said ) ).catch( () => {} );
}

byId( "link-copy" ).addEventListener( "click" , () => copyFrom( byId( "link-address" ) , "link.copied" ) );

byId( "share-button" ).addEventListener( "click" , shareBoard );
byId( "people-button" ).addEventListener( "click" , openPeople );
byId( "link-button" ).addEventListener( "click" , viewLink );
byId( "board-first" ).addEventListener( "click" , async () => {
	await host.go( "/" );
	started = false;
	await start();
});

// Start

// start also runs again after it failed.
async function start() {
	if ( started ) return refresh();
	board.state = "loading";
	try {
		const [ boardDocs , cardDocs ] = await readAll();
		// A second start was faster.
		if ( started ) return;
		takeAll( boardDocs , cardDocs );
		started = true;
		if ( !isHard() ) remind();
		if ( current !== null ) showView( host.view );
		document.documentElement.dataset.started = "yes";
	} catch ( error ) {
		board.fail( error );
	}
}

await host.ready;
searchField.placeholder = host.text( "search.field" );
searchField.setAttribute( "aria-label" , host.text( "search.field" ) );
byId( "search-empty" ).setAttribute( "aria-label" , host.text( "search.empty" ) );
host.on( "view" , ( view ) => { if ( started ) showView( view ); } );
host.onChange( refresh );
board.addEventListener( "retry" , start );
// A page that was hidden reads everything again, and one that is shown again saves what is typed.
document.addEventListener( "visibilitychange" , () => {
	if ( document.hidden ) saveTexts();
	else start();
});
// Leaving the page is not always a blur.
addEventListener( "pagehide" , saveTexts );
// The host waits a moment for it. A card that could not be saved gets another try.
host.on( "leave" , () => {
	saveTexts();
	for ( const [ id , card ] of [ ...lost ] ) create( id , card );
});
// What was asked in vain is asked again.
host.on( "online" , ( { isOnline } ) => {
	if ( isOnline && current !== null && namesOf === undefined ) learnGroup();
	if ( isOnline && !isHard() ) remind();
});
await start();

// The list of the card with the focus gets the new one, or else the one that is seen first.
function addHere() {
	if ( !mayChange() || lists.length === 0 ) return;
	const face = focusedFace();
	( lists.find( ( { box } ) => face && box.contains( face ) ) ?? nearestList() ).field.focus();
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
