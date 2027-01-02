// Uno. The list of games is the view "/", the form for a new one "/new", and a game "/table/<id>". Every
// move is a call of the lambda, which decides. The page shows what it wrote.
import { COLORS , capital , draw as drawCards , isWild , nameOf , picture , shapeOf } from "./cards.js";
import { fitting } from "./rules_of.js";

const byId = ( id ) => document.getElementById( id );
const UNO = "lambdas/uno";
const message = byId( "message" );

// How long a move of somebody else stays before the next one is shown, in milliseconds.
const PACE = 900;
const FLIGHT = 320;
// Whoever is further behind than this sees only the last few moves. Three computer players can do about
// as much in one turn.
const MOST_BEHIND = 12;
const LAST_FEW = 4;
// How far a card has to be pulled before it is dragged and not pressed, in pixels.
const PULL = 8;

const make = ( name , look = "" , ...children ) => {
	const element = document.createElement( name );
	if ( look ) element.className = look;
	element.append( ...children );
	return element;
};
const wait = ( time ) => new Promise( ( resolve ) => { setTimeout( resolve , time ); } );
const isCalm = () => matchMedia( "(prefers-reduced-motion: reduce)" ).matches;
const mayPlay = () => !host.link && ![ "viewer" , "visitor" ].includes( host.me.role );

// Names

const names = new Map();

// learn asks for the names of accounts that are not known yet.
async function learn( tables ) {
	const all = new Set( tables.flatMap( ( { data } ) => data.players.map( ( { account } ) => account ) ) );
	const unknown = [ ...all ].filter( ( account ) => account && account !== host.me.id && !names.has( account ) );
	if ( unknown.length === 0 ) return false;
	try {
		for ( const { id , name } of await host.people.byId( unknown ) ) names.set( id , name );
	} catch { return false; }
	return true;
}

// nameOfSeat counts the computer players, so that each has a name of its own.
function nameOfSeat( players , seat ) {
	const { account } = players[ seat ];
	if ( account ) return account === host.me.id ? host.text( "say.you" ) : names.get( account ) ?? host.text( "name.somebody" );
	return host.text( "name.computer" , { number: players.slice( 0 , seat + 1 ).filter( ( one ) => !one.account ).length } );
}

// Views

let shown = 0;
let stops = [];

const stopAll = () => { for ( const stop of stops.splice( 0 ) ) stop(); };

async function show() {
	const mine = ++shown;
	stopAll();
	const id = host.view.match( /^\/table\/([^/]+)$/ )?.[ 1 ];
	const view = id ? "table" : host.view === "/new" && mayPlay() ? "new" : "list";
	for ( const one of [ "list" , "new" , "missing" , "table" ] ) byId( one ).hidden = one !== view || one === "table";
	if ( view === "table" ) openTable( id , () => mine === shown );
	else if ( view === "new" ) byId( "new-people" ).querySelector( "input" )?.focus();
	else showList();
}

async function go( view , options ) {
	await host.go( view , options );
	await show();
}

// The list

function showList() {
	byId( "list-new" ).hidden = !mayPlay();
	let tables = [];
	stops.push( host.docs.watch( "tables" , { limit: 500 } , async ( { items } ) => {
		tables = items;
		drawList( tables );
		if ( await learn( tables ) ) drawList( tables );
	}));
}

const seatOf = ( table ) => table.data.players.findIndex( ( { account } ) => account === host.me.id );
const isMine = ( table ) => [ "play" , "drawn" ].includes( table.data.phase ) && table.data.now.turn === seatOf( table );

function stateOf( table ) {
	const { phase , now , players } = table.data;
	if ( phase === "over" ) return host.text( "list.over" );
	if ( phase === "round_over" ) return host.text( "list.round_over" );
	return isMine( table ) ? host.text( "list.your_turn" ) : host.text( "list.turn" , { name: nameOfSeat( players , now.turn ) } );
}

// Those that wait for this person come first, and those that are over last.
function drawList( tables ) {
	const rank = ( table ) => table.data.phase === "over" ? 2 : isMine( table ) ? 0 : 1;
	tables.sort( ( a , b ) => rank( a ) - rank( b ) || ( a.changed_at < b.changed_at ? 1 : -1 ) );
	const focused = document.activeElement?.dataset.table;
	byId( "list-tables" ).replaceChildren( ...tables.map( ( table ) => {
		const { players } = table.data;
		const others = players.map( ( _ , seat ) => seat ).filter( ( seat ) => seat !== seatOf( table ) ).map( ( seat ) => nameOfSeat( players , seat ) );
		const row = make( "button" , "row-button" , make( "span" , "row-title" , new Intl.ListFormat( [] ).format( others ) ) , make( "span" , "row-state" , stateOf( table ) ) );
		row.type = "button";
		row.dataset.table = table.id;
		row.classList.toggle( "is-mine" , isMine( table ) );
		row.addEventListener( "click" , () => go( `/table/${table.id}` ) );
		return row;
	}));
	byId( "list-tables" ).hidden = tables.length === 0;
	byId( "list-empty" ).hidden = tables.length > 0;
	if ( focused ) byId( "list-tables" ).querySelector( `[data-table="${CSS.escape( focused )}"]` )?.focus();
}

byId( "list-new" ).addEventListener( "click" , () => go( "/new" ) );
byId( "new-back" ).addEventListener( "click" , () => go( "/" , { back: true } ) );
for ( const id of [ "missing-back" , "table-back" ] ) byId( id ).addEventListener( "click" , () => go( "/" , { back: true } ) );

// A new game

// begin gives whether the game is there. It opens the table.
async function begin( button , players , target ) {
	button.disabled = true;
	try {
		const { table } = await host.call( UNO , { action: "new" , players , target } );
		await go( `/table/${table}` , { replace: true } );
	} catch ( error ) {
		// The first is from a collection that people can write, and the second from one that hides nothing.
		const isMissing = error.code === "bad_input" && /seen_by|can_send/.test( `${error.field} ${error.message}` );
		message.show( host.text( isMissing ? "message.not_set_up" : "message.not_started" ) );
	} finally {
		button.disabled = false;
	}
}

byId( "new-form" ).addEventListener( "submit" , ( event ) => {
	event.preventDefault();
	const people = byId( "new-people" ).value.map( ( { id } ) => id );
	const players = [ ...people , ...Array.from( { length: Number( byId( "new-computers" ).value ) } , () => "computer" ) ];
	const fits = players.length >= 1 && players.length <= 3;
	byId( "new-problem" ).hidden = fits;
	if ( fits ) begin( byId( "new-start" ) , players , Number( byId( "new-target" ).value ) );
});

// A game

// What is open: the doc of the table, the hand, and what the screen shows of them now. `now` is behind
// the doc while moves are shown one after the other.
let open = null;

function openTable( id , isNewest ) {
	const one = { id , table: null , hand: null , now: null , last: 0 , isShowing: false , isBusy: false , wild: null , line: null , ghosts: new Map() };
	open = one;
	byId( "hand" ).replaceChildren();
	byId( "status" ).textContent = "";
	byId( "picker" ).hidden = true;
	stops.push( () => {
		if ( open === one ) open = null;
		for ( const ghost of one.ghosts.values() ) ghost.remove();
		one.line?.close();
	});
	let seat = -1;
	stops.push( host.docs.watch( "tables" , id , async ( table ) => {
		byId( "table" ).hidden = !table;
		byId( "missing" ).hidden = Boolean( table );
		if ( !table ) return;
		one.table = table;
		if ( seat === -1 ) {
			seat = seatOf( table );
			const stop = host.docs.watch( "hands" , `${id}.${seat}` , ( hand ) => {
				one.hand = hand?.data ?? null;
				if ( open === one ) drawTable();
			});
			if ( isNewest() ) stops.push( stop ); else stop();
			one.line = host.channel( { collection: "tables" , id } );
			one.line.on( "drag" , ( where , { by } ) => drawGhost( one , by , where ) );
			if ( !isNewest() ) one.line.close();
		}
		if ( await learn( [ table ] ) && open === one ) drawTable();
		if ( open === one ) follow( one );
	}));
}

// follow shows what happened since the last time, one thing after the other, and ends with the table
// as it is now. Whoever comes in later sees only that.
async function follow( one ) {
	if ( one.isShowing ) return;
	one.isShowing = true;
	try {
		while ( open === one ) {
			const { events , now } = one.table.data;
			const isFirst = one.now === null || document.hidden;
			const behind = events.filter( ( { n } ) => n > one.last );
			const next = isFirst ? null : behind.at( behind.length > MOST_BEHIND ? -LAST_FEW : 0 );
			if ( !next ) {
				const last = events.at( -1 );
				if ( isFirst && last ) say( tell( last ) );
				one.last = last?.n ?? 0;
				one.now = now;
				break;
			}
			const before = one.now;
			one.last = next.n;
			one.now = next.shot;
			say( tell( next ) );
			drawTable();
			await move( next , before );
			const seat = seatOf( one.table );
			if ( open === one && events.at( -1 ).n > next.n && !( next.seat === seat && next.kind === "played" ) ) await wait( PACE - FLIGHT );
		}
	} finally {
		one.isShowing = false;
	}
	if ( open === one ) {
		drawTable();
		sayTurn();
	}
}

// Texts

const say = ( text ) => { byId( "status" ).textContent = text; };

// tell puts something that happened into words.
function tell( { seat , kind , card , count , shot } ) {
	const { players , target , phase } = open.table.data;
	const isLast = kind === "won" && phase === "over";
	const isMe = players[ seat ].account === host.me.id;
	const name = {
		played: isWild( card ?? "" ) ? "played_color" : "played",
		drew: count === 0 ? "drew_none" : "drew",
		won: isLast && target > 0 ? "won_game" : "won",
	}[ kind ] ?? kind;
	const values = { name: nameOfSeat( players , seat ) , card: card ? nameOf( card ) : "" , color: host.text( `color.${shot.color}` ) , count , score: players[ seat ].score };
	return host.text( isMe && ![ "dealt" , "shuffled" ].includes( kind ) ? `say.you_${name}` : `say.${name}` , values );
}

// sayTurn adds whose turn it is to what happened last.
function sayTurn() {
	const { phase , players } = open.table.data;
	if ( ![ "play" , "drawn" ].includes( phase ) ) return;
	const mine = open.now.turn === seatOf( open.table );
	const text = !mine ? host.text( "say.waiting" , { name: nameOfSeat( players , open.now.turn ) } )
		: phase === "drawn" ? host.text( "say.your_drawn" )
			: host.text( open.hand && fits().size === 0 ? "say.your_turn_draw" : "say.your_turn" );
	const last = open.table.data.events.at( -1 );
	// Who drew a card knows that.
	say( phase === "drawn" && mine ? text : `${last ? tell( last ) : ""} ${text}`.trim() );
}

// Drawing

const fits = () => fitting( open.hand.cards , open.now , open.hand.drawn );

// mayMove says whether this person can do something now.
function mayMove() {
	return mayPlay() && host.isOnline && !open.isBusy && !open.isShowing && open.hand && open.hand.version === open.table.data.version
		&& [ "play" , "drawn" ].includes( open.table.data.phase ) && open.now.turn === seatOf( open.table );
}

function drawTable() {
	if ( !open?.table ) return;
	const { now = null } = open;
	if ( !now ) return;
	const { players , phase , round , target } = open.table.data;
	const seat = seatOf( open.table );
	byId( "table-round" ).textContent = host.text( target > 0 ? "table.round_of" : "table.round" , { round , target } );
	byId( "table-leave" ).hidden = !mayPlay();
	drawSeats( players , seat );

	const deck = byId( "deck" );
	const mine = mayMove();
	deck.disabled = !mine || phase !== "play";
	deck.setAttribute( "aria-label" , host.text( "table.deck" , { count: now.deck } ) );
	if ( !deck.firstChild ) deck.append( picture() , make( "span" , "count" ) );
	deck.querySelector( ".count" ).textContent = now.deck;
	deck.classList.toggle( "is-wanted" , !deck.disabled && fits().size === 0 );

	const pile = byId( "pile" );
	if ( pile.dataset.card !== now.top ) {
		pile.dataset.card = now.top;
		pile.replaceChildren( picture( now.top ) );
	}
	pile.setAttribute( "role" , "img" );
	pile.setAttribute( "aria-label" , host.text( "table.pile" , { card: nameOf( now.top ) } ) );
	byId( "color" ).dataset.color = now.color;
	byId( "color-shape" ).replaceChildren( shapeOf( now.color ) );
	byId( "color-name" ).textContent = capital( host.text( `color.${now.color}` ) );
	const way = byId( "way" );
	way.className = `bi bi-arrow-${now.is_forward ? "clockwise" : "counterclockwise"}`;
	way.setAttribute( "aria-label" , host.text( now.is_forward ? "table.forward" : "table.backward" ) );

	const isQuiet = !open.isShowing && !open.isBusy && mayPlay();
	byId( "keep" ).hidden = !mine || phase !== "drawn";
	byId( "next" ).hidden = !isQuiet || phase !== "round_over";
	byId( "again" ).hidden = !isQuiet || phase !== "over";
	for ( const id of [ "next" , "again" , "table-leave" ] ) byId( id ).disabled = !host.isOnline;
	byId( "picker" ).hidden = !open.wild || !mine;
	byId( "mine" ).textContent = `${host.text( "table.hand" )} · ${host.text( "table.score" , { score: players[ seat ]?.score ?? 0 } )}`;
	drawHand( mine );
}

// The others, from the one who sits next.
function drawSeats( players , seat ) {
	const box = byId( "seats" );
	box.setAttribute( "aria-label" , host.text( "table.others" ) );
	const order = players.map( ( _ , step ) => ( seat + step ) % players.length ).filter( ( one ) => one !== seat );
	box.replaceChildren( ...order.map( ( at ) => {
		const count = open.now.counts[ at ];
		const name = nameOfSeat( players , at );
		const fan = make( "span" , "fan" , ...Array.from( { length: Math.min( count , 7 ) } , () => picture() ) );
		const one = make( "div" , "seat" , make( "span" , "seat-name" , name ) , fan , make( "span" , "seat-line" , make( "span" , "count" , String( count ) ) , make( "span" , "" , host.text( "table.score" , { score: players[ at ].score } ) ) ) );
		if ( count === 1 ) one.append( make( "span" , "uno" , host.text( "table.uno" ) ) );
		one.dataset.seat = at;
		one.setAttribute( "role" , "img" );
		one.setAttribute( "aria-label" , host.text( "table.seat" , { name , cards: count , score: players[ at ].score } ) );
		one.classList.toggle( "is-turn" , at === open.now.turn && [ "play" , "drawn" ].includes( open.table.data.phase ) );
		return one;
	}));
}

function drawHand( mine ) {
	const box = byId( "hand" );
	box.setAttribute( "aria-label" , host.text( "table.hand" ) );
	const cards = open.hand?.cards ?? [];
	const good = mine ? fits() : new Set();
	// The keyboard stays at the same place, or goes to the first card that fits.
	const had = [ ...box.children ].indexOf( document.activeElement );
	const old = [ ...box.children ];
	const isSame = old.length === cards.length && cards.every( ( card , at ) => old[ at ].dataset.card === card );
	if ( !isSame ) box.replaceChildren( ...cards.map( makeCard ) );
	for ( const button of box.children ) {
		const fits = good.has( button.dataset.card );
		button.classList.toggle( "is-good" , fits );
		button.classList.toggle( "is-dim" , mine && !fits );
		button.setAttribute( "aria-disabled" , String( !fits ) );
		button.classList.toggle( "is-picked" , Boolean( open.wild ) && button.dataset.card === open.wild && ![ ...box.querySelectorAll( ".is-picked" ) ].some( ( one ) => one !== button ) );
	}
	if ( had !== -1 && !isSame ) ( box.querySelector( ".is-good" ) ?? box.children[ Math.min( had , cards.length - 1 ) ] )?.focus();
}

function makeCard( card ) {
	const button = make( "button" , "playing" , picture( card ) );
	button.type = "button";
	button.dataset.card = card;
	button.setAttribute( "aria-label" , nameOf( card ) );
	button.addEventListener( "click" , () => { if ( !wasDragged ) pick( card ); } );
	button.addEventListener( "pointerdown" , ( event ) => grab( event , button , card ) );
	return button;
}

// Moving cards

const middleOf = ( element ) => {
	const box = element.getBoundingClientRect();
	return { x: box.left + box.width / 2 , y: box.top + box.height / 2 };
};
const placeOf = ( seat ) => seat === seatOf( open.table ) ? byId( "hand" ) : byId( "seats" ).querySelector( `[data-seat="${seat}"]` );

// move shows a card on its way. What is drawn or kept shows its back.
async function move( { seat , kind , card } , before ) {
	const [ deck , pile , place ] = [ byId( "deck" ) , byId( "pile" ) , placeOf( seat ) ];
	const isPlayed = kind === "played";
	if ( isCalm() || !place || !( isPlayed || [ "drew" , "took" ].includes( kind ) ) ) return;
	const mine = seat === seatOf( open.table );
	// A card that this person dragged lies there already.
	if ( isPlayed && mine && wasDropped ) { wasDropped = false; return; }
	const [ from , to ] = [ middleOf( isPlayed ? place : deck ) , middleOf( isPlayed ? pile : place ) ];
	const flying = make( "span" , "flying" , picture( isPlayed ? card : null ) );
	if ( isPlayed ) pile.replaceChildren( picture( before.top ) );
	byId( "air" ).append( flying );
	const at = ( { x , y } , turned ) => `translate( ${x}px , ${y}px ) translate( -50% , -50% ) rotate( ${turned}deg )`;
	await flying.animate( [ { transform: at( from , -12 ) } , { transform: at( to , 0 ) } ] , { duration: FLIGHT , easing: "ease-out" } ).finished.catch( () => {} );
	flying.remove();
	if ( isPlayed ) pile.replaceChildren( picture( pile.dataset.card ) );
}

let wasDragged = false;
let wasDropped = false;

// grab lets a card follow the finger. Dropped on the middle of the table it is played. The others see
// how far it is on its way, and never which one it is.
function grab( event , button , card ) {
	wasDragged = false;
	if ( event.button !== 0 || button.getAttribute( "aria-disabled" ) === "true" ) return;
	const one = open;
	const [ x , y ] = [ event.clientX , event.clientY ];
	const [ from , to ] = [ middleOf( button ) , middleOf( byId( "pile" ) ) ];
	const length = Math.hypot( to.x - from.x , to.y - from.y ) || 1;
	let flying = null;
	let isNear = false;
	button.setPointerCapture( event.pointerId );
	const follow = ( { clientX , clientY } ) => {
		if ( !flying && Math.hypot( clientX - x , clientY - y ) < PULL ) return;
		if ( !flying ) {
			flying = make( "span" , "flying is-held" , picture( card ) );
			byId( "air" ).append( flying );
			button.classList.add( "is-away" );
			wasDragged = true;
		}
		flying.style.transform = `translate( ${clientX}px , ${clientY}px ) translate( -50% , -50% )`;
		const [ dx , dy ] = [ clientX - from.x , clientY - from.y ];
		const way = ( dx * ( to.x - from.x ) + dy * ( to.y - from.y ) ) / length ** 2;
		const side = ( dx * ( to.y - from.y ) - dy * ( to.x - from.x ) ) / length ** 2;
		isNear = way > 0.55;
		byId( "pile" ).classList.toggle( "is-near" , isNear );
		const clip = ( value , least ) => Math.round( Math.min( Math.max( value , least ) , 1.2 ) * 1000 ) / 1000;
		one.line?.send( "drag" , { way: clip( way , 0 ) , side: clip( side , -1.2 ) } );
	};
	const end = ( { type } ) => {
		for ( const name of [ "pointermove" , "pointerup" , "pointercancel" ] ) button.removeEventListener( name , name === "pointermove" ? follow : end );
		byId( "pile" ).classList.remove( "is-near" );
		button.classList.remove( "is-away" );
		if ( !flying ) return;
		flying.remove();
		one.line?.send( "drag" , { is_over: true } );
		// The press that follows a drag comes right after it.
		setTimeout( () => { wasDragged = false; } );
		if ( type !== "pointerup" || !isNear || open !== one ) return;
		wasDropped = !isWild( card );
		pick( card );
	};
	button.addEventListener( "pointermove" , follow );
	button.addEventListener( "pointerup" , end );
	button.addEventListener( "pointercancel" , end );
}

// drawGhost shows a card that somebody else drags, from its back.
function drawGhost( one , by , { way , side , is_over: isOver } ) {
	if ( open !== one || !one.table || by === host.me.id ) return;
	const seat = one.table.data.players.findIndex( ( { account } ) => account === by );
	const place = seat === -1 ? null : placeOf( seat );
	const ghost = one.ghosts.get( by );
	if ( isOver || !place || !Number.isFinite( way ) || !Number.isFinite( side ) ) {
		ghost?.remove();
		one.ghosts.delete( by );
		return;
	}
	const card = ghost ?? make( "span" , "flying is-ghost" , picture() );
	if ( !ghost ) {
		one.ghosts.set( by , card );
		byId( "air" ).append( card );
	}
	const [ from , to ] = [ middleOf( place ) , middleOf( byId( "pile" ) ) ];
	const [ dx , dy ] = [ to.x - from.x , to.y - from.y ];
	card.style.transform = `translate( ${from.x + dx * way + dy * side}px , ${from.y + dy * way - dx * side}px ) translate( -50% , -50% )`;
	// Whoever goes away in the middle of it sends no end.
	clearTimeout( card.timer );
	card.timer = setTimeout( () => drawGhost( one , by , { is_over: true } ) , 5000 );
}

// Moves

// act sends a move. The hand shows it right away, and again as before if the lambda says no.
async function act( input , card ) {
	const one = open;
	one.isBusy = true;
	one.wild = null;
	const before = one.hand;
	if ( card ) {
		const cards = [ ...before.cards ];
		cards.splice( cards.indexOf( card ) , 1 );
		one.hand = { ...before , cards };
	}
	drawTable();
	try {
		await host.call( UNO , { ...input , table: one.id , version: one.table.data.version } );
	} catch ( error ) {
		wasDropped = false;
		if ( one.hand?.version === before?.version ) one.hand = before;
		const isLate = [ "moved_on" , "not_your_turn" , "not_now" ].includes( error.code );
		message.show( host.text( isLate ? "message.moved_on" : "message.failed" ) );
	} finally {
		one.isBusy = false;
		if ( open === one ) drawTable();
	}
}

function pick( card ) {
	if ( !mayMove() || !fits().has( card ) ) return;
	if ( !isWild( card ) ) { act( { action: "play" , card } , card ); return; }
	open.wild = card;
	drawTable();
	byId( "picker-colors" ).firstElementChild.focus();
}

byId( "deck" ).addEventListener( "click" , () => act( { action: "draw" } ) );
byId( "keep" ).addEventListener( "click" , () => act( { action: "keep" } ) );
byId( "next" ).addEventListener( "click" , () => act( { action: "next" } ) );
byId( "again" ).addEventListener( "click" , () => {
	const { players , target } = open.table.data;
	begin( byId( "again" ) , players.filter( ( { account } ) => account !== host.me.id ).map( ( { account } ) => account ?? "computer" ) , target );
});

function putBack() {
	const { wild } = open;
	open.wild = null;
	drawTable();
	byId( "hand" ).querySelector( `[data-card="${wild}"]` )?.focus();
}

byId( "picker-back" ).addEventListener( "click" , putBack );
byId( "picker" ).addEventListener( "keydown" , ( event ) => {
	if ( event.key !== "Escape" ) return;
	event.preventDefault();
	putBack();
});

// The arrows go through the hand.
byId( "hand" ).addEventListener( "keydown" , ( event ) => {
	const step = { ArrowRight: 1 , ArrowLeft: -1 }[ event.key ];
	const all = [ ...byId( "hand" ).children ];
	const at = all.indexOf( document.activeElement );
	if ( !step || at === -1 || event.altKey || event.ctrlKey || event.metaKey ) return;
	event.preventDefault();
	all[ ( at + step + all.length ) % all.length ].focus();
});

byId( "table-leave" ).addEventListener( "click" , async () => {
	const { id , table } = open;
	const isLast = table.data.players.filter( ( { account } ) => account ).length === 1;
	if ( !await host.ask( host.text( isLast ? "table.leave_last" : "table.leave_question" ) , { yes: host.text( "table.leave_yes" ) , no: host.text( "table.leave_no" ) } ) ) return;
	try {
		await host.call( UNO , { action: "leave" , table: id } );
		await go( "/" , { back: true } );
	} catch {
		message.show( host.text( "message.not_left" ) );
	}
});

await host.ready;
drawCards();
for ( const option of byId( "new-target" ).options ) if ( option.value !== "0" ) option.textContent = host.text( "new.points" , { points: option.value } );
byId( "new-target" ).value = "500";
byId( "new-computers" ).value = "2";
// It reads its label once, when it comes into the page.
const people = make( "host-people" );
people.id = "new-people";
people.setAttribute( "only" , "people" );
people.setAttribute( "label" , host.text( "new.people" ) );
byId( "new-form" ).prepend( people );
byId( "picker-colors" ).append( ...COLORS.map( ( color ) => {
	const button = make( "button" , "btn color-choice" , shapeOf( color ) , make( "span" , "" , capital( host.text( `color.${color}` ) ) ) );
	button.type = "button";
	button.dataset.color = color;
	button.addEventListener( "click" , () => act( { action: "play" , card: open.wild , color } , open.wild ) );
	return button;
}));
host.on( "view" , show );
host.onOnline( ( { isOnline } ) => {
	if ( !open ) return;
	drawTable();
	if ( !isOnline ) say( host.text( "table.offline" ) ); else if ( open.now && !open.isShowing ) sayTurn();
});
await show();
document.documentElement.dataset.started = "yes";
