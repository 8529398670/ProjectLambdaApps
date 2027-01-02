// Stays on, and watches the sky for everybody in the instance. sky.js decides what there is to tell.
// People change their zones with sky-zones, and this hears of it from the docs.
import { ask } from "./feed.js";
import { Sky } from "./sky.js";
import { words } from "./words.js";

// One question for everybody together, in milliseconds. After each failure it waits twice as long.
const EVERY = 5000;
const LONGEST = 300_000;
const ALIVE = 15_000;
const SAVE = 30_000;
// Whoever looks hears this often that the sky is watched, also while the service is away.
const SHOW = 10_000;
// The host deletes the doc that says that somebody looks a minute after it was saved.
const LOOKS_FOR = 60_000;
const DAY = 24 * 60 * 60_000;
// A question that is given up stays open. With this many it is better to begin anew.
const MOST_OPEN = 10;

const sleep = ( time ) => new Promise( ( then ) => { setTimeout( then , time ); } );

async function all( collection ) {
	const found = [];
	let cursor = "";
	do {
		const { items , next } = await host.call( "docs.list" , { collection , limit: 500 , ...cursor && { cursor } } );
		found.push( ...items );
		cursor = next;
	} while ( cursor );
	return found;
}

export default async ( note ) => {
	const sky = new Sky( note?.told );
	// The note as it was saved last. One that is the same is not saved again.
	let saved = "";
	let isOver = false;
	const save = async () => {
		const now = sky.note();
		const text = JSON.stringify( now );
		if ( text === saved ) return;
		await host.call( "run.save" , { note: now } );
		saved = text;
	};

	const live = async () => {
		while ( !isOver ) {
			if ( ( await host.call( "always.alive" ) ).stop ) return;
			await sleep( ALIVE );
		}
	};

	const learn = ( collection , { id , data } ) => {
		if ( collection === "zones" ) sky.setZone( id , data );
		else if ( id.startsWith( "look." ) && typeof data?.account === "string" ) sky.setLook( data.account , data.place , Date.now() + LOOKS_FOR );
	};
	const get = async ( collection , id ) => {
		if ( collection === "aircraft" && !id.startsWith( "look." ) ) return;
		try {
			learn( collection , await host.call( "docs.get" , { collection , id } ) );
		} catch ( error ) {
			if ( error.code !== "not_found" ) throw error;
			if ( collection === "zones" ) sky.zones.delete( id );
		}
	};
	let isReady;
	const ready = new Promise( ( then ) => { isReady = then; } );
	const hear = async () => {
		for await ( const event of host.stream( "docs.watch" , { collections: [ "zones" , "aircraft" ] } ) ) {
			if ( event.kind === "stop" ) return;
			if ( event.kind === "open" ) {
				for ( const collection of [ "zones" , "aircraft" ] ) for ( const doc of await all( collection ) ) learn( collection , doc );
				isReady();
			}
			if ( event.kind !== "changed" ) continue;
			for ( const { id } of event.docs ) await get( event.collection , id );
			for ( const one of event.lost ?? [] ) if ( event.collection === "zones" ) sky.zones.delete( one?.id ?? one );
		}
	};

	// Nobody is told that a person was removed, and their zones would be watched for ever. A doc can only
	// be shown to somebody who is here.
	const tidy = async () => {
		for ( const { id , account } of [ ...sky.zones.values() ] ) {
			try {
				await host.call( "docs.share" , { collection: "zones" , id , seen_by: [ account ] } );
			} catch ( error ) {
				if ( error.code === "not_found" ) continue;
				if ( error.code !== "bad_input" ) throw error;
				await host.call( "docs.delete" , { collection: "zones" , id } );
				sky.zones.delete( id );
			}
		}
	};

	const tell = async ( found ) => {
		const { key , zone , after } = found;
		const until = new Date( Date.now() + Math.max( after , 60 ) * 1000 ).toISOString();
		try {
			await host.call( "notices.send" , { to: zone.account , ...words( found ) , link: `/zone/${zone.id}` , doc: { collection: "zones" , id: zone.id } , tag: key , until } );
		} catch ( error ) {
			// The zone can be gone by now, and one person can get too many. The others are still told.
			if ( typeof error.code !== "string" ) throw error;
			console.warn( `a notification was not sent: ${error.code}` );
		}
	};

	const show = async ( account , isDown ) => {
		const now = Date.now();
		const data = { at: now , is_down: isDown , ...sky.shown( account , now ) };
		const id = `sky.${account}`;
		const changes = [
			{ verb: "docs.replace" , input: { collection: "aircraft" , id , data , create: true } },
			{ verb: "docs.share" , input: { collection: "aircraft" , id , seen_by: [ account ] } },
		];
		try {
			await host.call( "docs.batch" , { changes } );
		} catch ( error ) {
			// Somebody who was removed can still have been looking.
			if ( error.code !== "bad_input" ) throw error;
			sky.looks.delete( account );
		}
	};

	const watch = async () => {
		await ready;
		let [ turn , failed , given , askAt , saveAt , tidyAt , showAt , shownFor ] = [ 0 , 0 , 0 , 0 , 0 , 0 , 0 , "" ];
		while ( !isOver ) {
			const now = Date.now();
			if ( now >= tidyAt ) {
				tidyAt = now + DAY;
				await tidy();
			}
			const areas = sky.areas( now );
			const lookers = [ ...sky.looks.keys() ];
			let isNew = false;
			if ( areas.length > 0 && now >= askAt ) {
				askAt = now + EVERY;
				isNew = true;
				try {
					sky.take( await ask( areas[ turn++ % areas.length ] ) );
					failed = 0;
				} catch ( error ) {
					failed++;
					if ( error.isLate ) given++;
					if ( given >= MOST_OPEN ) throw new Error( "adsb.fi did not answer many times" );
					askAt = Date.now() + Math.max( error.wait ?? 0 , Math.min( EVERY * 2 ** failed , LONGEST ) );
					console.warn( `adsb.fi: ${error.message}` );
				}
				const due = sky.due( Date.now() );
				for ( const found of due ) await tell( found );
				if ( due.length > 0 || now >= saveAt ) {
					saveAt = now + SAVE;
					await save();
				}
			}
			// Nobody looks most of the time, and then nothing is written.
			const looking = JSON.stringify( [ lookers , [ ...sky.zones.keys() ] ] );
			if ( isNew || looking !== shownFor || now >= showAt ) {
				showAt = now + SHOW;
				shownFor = looking;
				for ( const account of lookers ) await show( account , failed > 1 );
			}
			await sleep( 500 );
		}
	};

	await Promise.race( [ live() , hear() , watch() ] );
	isOver = true;
	await save();
};
