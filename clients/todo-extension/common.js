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
export const keep = ( key ) => chrome.storage.local.set( { key } );
export const forget = () => chrome.storage.local.remove( "key" );
export const kept = async () => ( await chrome.storage.local.get( "key" ) ).key ?? null;

export const enter = ( key ) => connect( key );

// isOver says whether a key will never work again.
export const isOver = ( { code } ) => [ "key_ended" , "bad_key" , "wrong_origin" ].includes( code );
export const isAway = ( { code } ) => [ "unreachable" , "offline" , "updating" , "stopping" ].includes( code );
