// The window of the extension: the page that the person is on, as a card.
import { byId , enter , fillTexts , forget , isAway , isOver , kept , say } from "./common.js";

const FIRST = "main";
const form = byId( "card" );

// The instances that are connected, each with its key, what uses it, its account and its boards.
let places = [];

function tell( name , isTrouble = false ) {
	byId( "said" ).textContent = name ? say( name ) : "";
	byId( "said" ).classList.toggle( "trouble" , isTrouble );
}

function askToConnect( why ) {
	form.hidden = true;
	byId( "connect" ).hidden = false;
	tell( why );
	byId( "connect" ).focus();
}

async function failed( error , { key } ) {
	if ( isOver( error ) ) {
		await forget( key );
		askToConnect( "ended" );
	} else {
		tell( isAway( error ) ? "offline" : "failed" , true );
	}
}

// The first board is the one that cards without a board are on. It has no doc until it is changed.
async function boardsOf( host ) {
	const found = ( await host.docs.list( "boards" ) ).sort( ( a , b ) => ( b.id === FIRST ) - ( a.id === FIRST ) || ( a.data.order ?? 0 ) - ( b.data.order ?? 0 ) );
	if ( found.length === 0 ) found.push( { id: FIRST , data: {} } );
	return found;
}

// The first board has the same ID in every instance, so a choice says the account too.
async function showBoards() {
	const found = places.flatMap( ( { account , boards } , at ) => boards.map( ( board ) => ( { ...board , at , choice: `${account} ${board.id}` } ) ) );
	byId( "board" ).replaceChildren( ...found.map( ( { id , data , at , choice } ) => {
		const option = new Option( data.name || say( "first_board" ) , choice );
		Object.assign( option.dataset , { at , id } );
		option.dataset.list = Object.entries( data.lists ?? {} ).sort( ( [ , a ] , [ , b ] ) => ( a.order ?? 0 ) - ( b.order ?? 0 ) )[ 0 ]?.[ 0 ] ?? "todo";
		return option;
	}));
	const { board } = await chrome.storage.local.get( "board" );
	if ( found.some( ( { choice } ) => choice === board ) ) byId( "board" ).value = board;
	byId( "board-box" ).hidden = found.length < 2;
}

// The ID is chosen once, so that a second press after a lost answer adds no second card.
const id = crypto.randomUUID().replaceAll( "-" , "" );

async function add() {
	const title = byId( "title" ).value.trim().replaceAll( /\s+/g , " " );
	if ( !title ) return;
	const { at , id: board , list } = byId( "board" ).selectedOptions[ 0 ].dataset;
	const place = places[ at ];
	const card = { title , note: byId( "note" ).value.trim() , list , order: Date.now() , done: false };
	if ( board !== FIRST ) card.board = board;
	byId( "add" ).disabled = true;
	tell( "adding" );
	try {
		await place.host.docs.create( "cards" , card , { id } ).catch( ( error ) => { if ( error.code !== "id_taken" ) throw error; } );
		await chrome.storage.local.set( { board: byId( "board" ).value } );
		form.hidden = true;
		tell( "added" );
		setTimeout( () => window.close() , 1200 );
	} catch ( error ) {
		byId( "add" ).disabled = false;
		await failed( error , place );
	}
}

fillTexts();
byId( "connect" ).addEventListener( "click" , () => chrome.runtime.openOptionsPage() );
byId( "settings" ).addEventListener( "click" , () => chrome.runtime.openOptionsPage() );
form.addEventListener( "submit" , ( event ) => {
	event.preventDefault();
	add();
});

// open gives a place, or the error that it has instead.
async function open( key ) {
	try {
		const host = await enter( key );
		const [ { id: account } , boards ] = await Promise.all( [ host.me() , boardsOf( host ) ] );
		return { key , host , account , boards };
	} catch ( error ) {
		return { key , error };
	}
}

const keys = await kept();
if ( keys.length > 0 ) {
	const [ tab ] = await chrome.tabs.query( { active: true , currentWindow: true } );
	byId( "title" ).value = tab?.title ?? "";
	byId( "note" ).value = /^https?:/.test( tab?.url ?? "" ) ? tab.url : "";
	const all = await Promise.all( keys.map( open ) );
	// An instance that was connected twice is there once.
	places = [ ...new Map( all.filter( ( { error } ) => !error ).map( ( place ) => [ place.account , place ] ) ).values() ];
	for ( const { key , error } of all ) if ( error && isOver( error ) ) await forget( key );
	if ( places.length > 0 ) {
		await showBoards();
		form.hidden = false;
		byId( "title" ).select();
	} else {
		await failed( all[ 0 ].error , all[ 0 ] );
	}
} else {
	askToConnect( "connect_first" );
}
