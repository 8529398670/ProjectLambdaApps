// What both pages of the extension share.
import { connect } from "./script.js";

export const byId = ( id ) => document.getElementById( id );
export const say = ( name ) => chrome.i18n.getMessage( name );

// Every text of the pages is in _locales.
export function fillTexts() {
	document.documentElement.lang = chrome.i18n.getUILanguage();
	for ( const node of document.querySelectorAll( "[data-text]" ) ) node.textContent = say( node.dataset.text );
}

// The key stays in the storage of the extension, which no web page can read.
// There is one for each instance that the person connected.
export const kept = async () => [ ( await chrome.storage.local.get( "key" ) ).key ?? [] ].flat();
export const keep = async ( key ) => chrome.storage.local.set( { key: [ ...await kept() , key ] } );
// forget takes one key away, or all.
export async function forget( gone = null ) {
	const left = gone ? ( await kept() ).filter( ( { key } ) => key !== gone.key ) : [];
	await ( left.length > 0 ? chrome.storage.local.set( { key: left } ) : chrome.storage.local.remove( "key" ) );
}

export const enter = ( key ) => connect( key );

// isOver says whether a key will never work again.
export const isOver = ( { code } ) => [ "key_ended" , "bad_key" , "wrong_origin" ].includes( code );
export const isAway = ( { code } ) => [ "unreachable" , "offline" , "updating" , "stopping" ].includes( code );
