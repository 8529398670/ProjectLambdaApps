// Asks adsb.fi what flies around a place. It allows one question a second and is for personal use.
import { readAnswer } from "./sky.js";

const ADDRESS = "https://opendata.adsb.fi/api/v3";
const WAITS = 20_000;

const late = () => new Promise( ( _ , fail ) => { setTimeout( () => fail( Object.assign( new Error( "it did not answer in time" ) , { isLate: true } ) ) , WAITS ); } );

export async function ask( { lat , lon , miles } ) {
	const get = async () => {
		const answer = await host.fetch( `${ADDRESS}/lat/${lat}/lon/${lon}/dist/${miles}` , { headers: { Accept: "application/json" , "User-Agent": "projectlambda-sky" } } );
		if ( !answer.ok ) {
			const wait = Number( answer.headers.get( "retry-after" ) );
			throw Object.assign( new Error( `it answered ${answer.status}` ) , { wait: wait > 0 ? wait * 1000 : 0 } );
		}
		return readAnswer( await answer.json() , Date.now() );
	};
	return Promise.race( [ get() , late() ] );
}
