// The window of the extension: the page that the person is on, as a card.
import { byId , enter , fillTexts , forget , isAway , isOver , kept , say } from "./common.js";

const FIRST = "main";
const form = byId( "card" );

let host = null;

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

async function failed( error ) {
	if ( isOver( error ) ) {
		await forget();
		askToConnect( "ended" );
	} else {
		tell( isAway( error ) ? "offline" : "failed" , true );
	}
}

// The first board is the one that cards without a board are on. It has no doc until it is changed.
async function showBoards() {
	const found = ( await host.docs.list( "boards" ) ).sort( ( a , b ) => ( b.id === FIRST ) - ( a.id === FIRST ) || ( a.data.order ?? 0 ) - ( b.data.order ?? 0 ) );
	if ( found.length === 0 ) found.push( { id: FIRST , data: {} } );
	byId( "board" ).replaceChildren( ...found.map( ( { id , data } ) => {
		const option = new Option( data.name || say( "first_board" ) , id );
		option.dataset.list = Object.entries( data.lists ?? {} ).sort( ( [ , a ] , [ , b ] ) => ( a.order ?? 0 ) - ( b.order ?? 0 ) )[ 0 ]?.[ 0 ] ?? "todo";
		return option;
	}));
	const { board } = await chrome.storage.local.get( "board" );
	if ( found.some( ( { id } ) => id === board ) ) byId( "board" ).value = board;
	byId( "board-box" ).hidden = found.length < 2;
}

// The ID is chosen once, so that a second press after a lost answer adds no second card.
const id = crypto.randomUUID().replaceAll( "-" , "" );

async function add() {
	const title = byId( "title" ).value.trim().replaceAll( /\s+/g , " " );
	if ( !title ) return;
	const board = byId( "board" );
	const card = { title , note: byId( "note" ).value.trim() , list: board.selectedOptions[ 0 ]?.dataset.list ?? "todo" , order: Date.now() , done: false };
	if ( board.value && board.value !== FIRST ) card.board = board.value;
	byId( "add" ).disabled = true;
	tell( "adding" );
	try {
		await host.docs.create( "cards" , card , { id } ).catch( ( error ) => { if ( error.code !== "id_taken" ) throw error; } );
		await chrome.storage.local.set( { board: board.value } );
		form.hidden = true;
		tell( "added" );
		setTimeout( () => window.close() , 1200 );
	} catch ( error ) {
		byId( "add" ).disabled = false;
		await failed( error );
	}
}

fillTexts();
byId( "connect" ).addEventListener( "click" , () => chrome.runtime.openOptionsPage() );
byId( "settings" ).addEventListener( "click" , () => chrome.runtime.openOptionsPage() );
form.addEventListener( "submit" , ( event ) => {
	event.preventDefault();
	add();
});

const key = await kept();
if ( key ) {
	const [ tab ] = await chrome.tabs.query( { active: true , currentWindow: true } );
	byId( "title" ).value = tab?.title ?? "";
	byId( "note" ).value = /^https?:/.test( tab?.url ?? "" ) ? tab.url : "";
	try {
		host = await enter( key );
		await showBoards();
		form.hidden = false;
		byId( "title" ).select();
	} catch ( error ) {
		await failed( error );
	}
} else {
	askToConnect( "connect_first" );
}
