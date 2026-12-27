// Boards with three lists each. A board and each card are docs, and every change is written
// straight to them. Only sorting a list is left to a lambda. A card says which board it is on
// with its field board, and one without it is on the first board, which is the one from the
// time when there was only one. A board that is shared has a group of its own, and the board and
// its cards are saved under it.

const FIRST = "main";

// Between two cards there is room for many moves before their numbers are too
// close to put another one in the middle.
const STEP = 1024;
const CLOSEST = 0.000001;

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
const home = () => {
	const all = sortedBoards().map( ( [ id ] ) => id );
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
			const [ boardDocs , cardDocs ] = await Promise.all( [ readBoards() , host.docs.list( "cards" ) ] );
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

// What a doc of a card or board says besides its data: its rights, who made it, and who
// changed it last and when.
const metaOf = ( doc ) => ( { can: doc.can , owner: doc.owner , by: doc.by , at: doc.changed_at } );

// takeAll shows what was read. It keeps the board that is shown if that is still there.
function takeAll( boardDocs , cardDocs ) {
	boards = new Map( boardDocs.map( ( doc ) => [ doc.id , { data: doc.data , meta: metaOf( doc ) } ] ) );
	cards = new Map( cardDocs.map( ( doc ) => [ doc.id , doc.data ] ) );
	marks = new Map( cardDocs.map( ( doc ) => [ doc.id , metaOf( doc ) ] ) );
	// A card that is there after all, such as when only the answer was lost, is saved.
	for ( const [ id , card ] of lost ) {
		if ( cards.has( id ) ) lost.delete( id );
		else cards.set( id , card );
	}
	for ( const [ id , text ] of typed ) if ( cards.has( id ) ) cards.get( id ).note = text;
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
	const docs = await host.docs.list( "boards" );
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
	save( () => host.docs.set( "cards" , id , fields ) );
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
	const group = groupOf( boardOf( card ) );
	save( async () => {
		try {
			await host.docs.create( "cards" , data , { id , ...group && { group } } );
		} catch ( error ) {
			// Only the answer was lost before.
			if ( error.code !== "id_taken" ) throw error;
		}
	} , { undo: () => {
		lost.set( id , card );
		draw();
	}});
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
		for ( let at = 0; at < writes.length; at += BATCH ) await host.docs.batch( writes.slice( at , at + BATCH ) );
	});
}

// sort leaves the cards of one list of this board to the lambda, which gets only those.
function sort( list , by ) {
	const id = current;
	save( async () => {
		const here = id === FIRST ? { or: [ { field: "board" , op: "is" , value: FIRST } , { field: "board" , op: "is_missing" } ] } : { field: "board" , op: "is" , value: id };
		const docs = [ { collection: "cards" , where: { and: [ { field: "list" , op: "is" , value: list } , here ] } , change: true } ];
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
	face.querySelector( ".face-retry" ).addEventListener( "click" , () => { if ( lost.has( id ) ) create( id , cards.get( id ) ); else saveNotes(); } );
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
		if ( field.value !== value ) {
			// What somebody else changed meanwhile is put in, and the cursor stays where it was.
			const at = field === document.activeElement ? [ field.selectionStart , field.selectionEnd ] : null;
			field.value = value;
			if ( at ) field.setSelectionRange( Math.min( at[ 0 ] , value.length ) , Math.min( at[ 1 ] , value.length ) );
		}
		// A field can change the text it is given, such as its line ends.
		shown.set( field , field.value );
	}
	const may = mayChange();
	titleField.readOnly = !may;
	noteField.readOnly = !may;
	byId( "panel-list" ).value = card.list;
	byId( "panel-list" ).disabled = !may;
	byId( "panel-done" ).checked = Boolean( card.done );
	byId( "panel-done" ).disabled = !may;
	// An element with a text of the host is shown or hidden by the host, so the box is.
	byId( "panel-delete-box" ).hidden = !may;
	showWho();
}

// showWho says quietly who made the card and who changed it last, on a board that is shared.
function showWho() {
	const who = byId( "panel-who" );
	const mark = marks.get( open );
	const lines = [];
	if ( mark && groupOf( current ) !== null && !host.link ) {
		const nameOf = ( account ) => account === host.me.id ? host.text( "who.you" ) : names.get( account );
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

// typeNote takes the text of the note as it is typed, and saves it when typing stops.
function typeNote() {
	if ( !cards.has( open ) || !mayChange() ) return;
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
	}});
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
	if ( !cards.has( open ) || !mayChange() ) return;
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
});

titleField.addEventListener( "change" , saveFields );
noteField.addEventListener( "input" , typeNote );
// A blur also comes when the window is left, which the field gets no change for.
noteField.addEventListener( "blur" , saveNotes );
titleField.addEventListener( "keydown" , ( event ) => {
	// Enter also ends a word that an input method is still putting together.
	if ( event.key !== "Enter" || event.isComposing ) return;
	event.preventDefault();
	panel.close();
});
byId( "panel-done" ).addEventListener( "change" , ( event ) => { if ( mayChange() ) change( open , { done: event.target.checked } ); } );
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

// learnGroup asks who manages the board that is shown and who is in its group, if it has one.
async function learnGroup() {
	const id = current;
	const group = groupOf( id );
	namesOf = group;
	learnedAt = Date.now();
	if ( group === null || isHard() ) return;
	try {
		const [ access , members ] = await Promise.all( [ host.docs.access( "boards" , id ) , host.groups.members( group ) ] );
		manages.set( id , access.manages === true );
		names = new Map( members.filter( ( one ) => one.account ).map( ( one ) => [ one.account , one.name ] ) );
	} catch {
		// Without it the buttons for managing stay away, and nobody is named.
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
	share.hidden = !entry || !mayManage() || ( group !== null && isDone );
	share.disabled = sharing !== null;
	const text = sharing ? host.text( "share.working" , sharing ) : host.text( group ? "share.finish" : "share.share" );
	if ( byId( "share-text" ).textContent !== text ) byId( "share-text" ).textContent = text;
	byId( "link-button" ).hidden = !group || !isDone || !mayManage();
}

// fillMenu fills the list of boards when the menu opens.
function fillMenu() {
	const item = ( text , run , { icon , isHere = false } = {} ) => {
		const button = document.createElement( "button" );
		button.type = "button";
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
	const items = sortedBoards().map( ( [ id ] ) => item( nameOfBoard( id ) , () => switchTo( id ) , { isHere: id === current } ) );
	if ( !isHard() ) items.push( item( host.text( "board.new" ) , newBoard , { icon: "plus-lg" } ) );
	if ( mayChange() ) items.push( item( host.text( "board.rename" ) , renameBoard , { icon: "pencil" } ) );
	if ( mayManage() && boards.size > 1 ) items.push( item( host.text( "board.delete" ) , deleteBoard , { icon: "trash" } ) );
	byId( "board-list" ).replaceChildren( ...items );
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
		await host.docs.set( "boards" , id , { name } );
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
	boards.delete( id );
	let isDeleted = true;
	const write = async () => {
		const deletes = [ ...ids.map( ( card ) => ( { collection: "cards" , id: card } ) ) , { collection: "boards" , id } ].map( ( input ) => ( { verb: "docs.delete" , input } ) );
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

// shareBoard makes a group for the board and puts the board and then its cards into it. Each
// step can be done again, so that pressing the button once more finishes what was cut short.
async function shareBoard() {
	const id = current;
	if ( sharing !== null || !boards.has( id ) || !mayManage() ) return;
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
			const { members } = await host.docs.access( "boards" , id );
			group = members.find( ( member ) => typeof member.group === "string" )?.group ?? null;
			if ( group === null ) group = ( await host.groups.create( nameOfBoard( id ) ) ).id;
			try {
				await host.docs.set( "boards" , id , { group } );
			} catch ( error ) {
				await host.groups.delete( group ).catch( () => {} );
				throw error;
			}
			entry.data.group = group;
		}
		await host.docs.putInGroup( "boards" , [ id ] , group );
		const docs = await host.docs.list( "cards" , { fields: [ "board" ] } );
		const ids = docs.filter( ( doc ) => boardOf( doc.data ) === id && !lost.has( doc.id ) ).map( ( doc ) => doc.id );
		sharing.total = ids.length;
		for ( let at = 0; at < ids.length; at += CHUNK ) {
			updateHead();
			await host.docs.putInGroup( "cards" , ids.slice( at , at + CHUNK ) , group );
			sharing.done = Math.min( ids.length , at + CHUNK );
		}
		await host.docs.set( "boards" , id , { shared: true } );
		entry.data.shared = true;
		manages.set( id , true );
		tell( "share.done" , "share.people" , openPeople );
	} catch {
		tell( "share.failed" );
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
		( { address } = await host.links.make( { group , collections: [ "boards" , "cards" ] , view: viewOfBoard( current ) } ) );
	} catch ( error ) {
		if ( error.code !== "not_allowed" ) tell( "link.failed" );
		return;
	}
	byId( "link-address" ).value = address;
	await byId( "link-dialog" ).show();
	if ( opener?.isConnected ) opener.focus();
}

byId( "link-copy" ).addEventListener( "click" , async () => {
	const field = byId( "link-address" );
	field.select();
	try {
		await navigator.clipboard.writeText( field.value );
	} catch {
		document.execCommand( "copy" );
	}
	host.announce( host.text( "link.copied" ) ).catch( () => {} );
});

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
		const [ boardDocs , cardDocs ] = await Promise.all( [ readBoards() , host.docs.list( "cards" ) ] );
		// A second start was faster.
		if ( started ) return;
		takeAll( boardDocs , cardDocs );
		started = true;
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
	if ( document.hidden ) saveNotes();
	else start();
});
// Leaving the page is not always a blur.
addEventListener( "pagehide" , saveNotes );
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
