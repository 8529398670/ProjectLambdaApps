// Which cards fit, by the same rules that the lambda has: shared/uno-rules, as WebAssembly.
import text from "./rules.js";
import { COLORS , isWild } from "./cards.js";

const NONE = 255;
const { instance } = await WebAssembly.instantiate( Uint8Array.from( atob( text ) , ( letter ) => letter.charCodeAt( 0 ) ) );

// The number of a kind of card, as in the rules.
const kindOf = ( card ) => isWild( card ) ? 52 + "WF".indexOf( card ) : COLORS.indexOf( card[ 0 ] ) * 13 + "0123456789SVD".indexOf( card[ 1 ] );
const bitOf = ( card ) => 1n << BigInt( kindOf( card ) );

// fitting gives a set with the cards of a hand that can be played on `top`.
export function fitting( hand , { top , color } , drawn ) {
	const held = hand.reduce( ( all , card ) => all | bitOf( card ) , 0n );
	const fits = instance.exports.playable( held , kindOf( top ) , COLORS.indexOf( color ) , drawn ? kindOf( drawn ) : NONE );
	return new Set( hand.filter( ( card ) => fits & bitOf( card ) ) );
}
