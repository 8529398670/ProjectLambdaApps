// The reminders of cards with a day. Each is a schedule of the person who set the day, and calls the
// lambda remind. They are compared with the cards whenever something changes and when the board
// opens, so one that was changed offline, by an undo or by Claude is put right too.

const PREFIX = "card:";
// When a card with a day and no time is due. The lambdas have the same.
const MORNING = "09:00";
// An account can have 1,000 schedules of all kinds. Later ones get theirs when the first are over.
const MOST = 900;
const WAIT = 400;
// What another instance says if no lambda runs there for this page.
const REFUSED = new Set( [ "no_instance" , "not_allowed" , "not_listed" , "not_found" , "key_expired" ] );

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

// The day and the time of a card, or null. Any page or lambda can write one.
export const dayOf = ( card ) => typeof card.due === "string" && DAY.test( card.due ) ? card.due : null;
export const timeOf = ( card ) => typeof card.due_time === "string" && TIME.test( card.due_time ) ? card.due_time : null;
const clockOf = ( card ) => `${dayOf( card )}T${timeOf( card ) ?? MORNING}`;

// now gives the day and time on the clock of the person, written as those of a card are.
function now() {
	const parts = { year: "numeric" , month: "2-digit" , day: "2-digit" , hour: "2-digit" , minute: "2-digit" , hourCycle: "h23" };
	const zone = host.me.time_zone || undefined;
	const all = Object.fromEntries( new Intl.DateTimeFormat( "en-US" , { ...parts , timeZone: zone } ).formatToParts( new Date() ).map( ( { type , value } ) => [ type , value ] ) );
	return `${all.year}-${all.month}-${all.day}T${all.hour}:${all.minute}`;
}

// isLate says whether a card is due. One without a time has the whole day.
export const isLate = ( card ) => dayOf( card ) !== null && !card.done && ( timeOf( card ) ? clockOf( card ) <= now() : dayOf( card ) < now().slice( 0 , 10 ) );

// showDay gives the day and time as this browser writes them.
export function showDay( card ) {
	const [ year , month , day ] = dayOf( card ).split( "-" ).map( Number );
	const [ hour , minute ] = ( timeOf( card ) ?? "0:0" ).split( ":" ).map( Number );
	const isThisYear = String( year ).padStart( 4 , "0" ) === now().slice( 0 , 4 );
	const how = { month: "short" , day: "numeric" , ...!isThisYear && { year: "numeric" } , ...timeOf( card ) && { hour: "numeric" , minute: "2-digit" } };
	return new Date( year , month - 1 , day , hour , minute ).toLocaleString( undefined , how );
}

// The reminders that there should be in an instance, by name. isMine says whose they are, and says
// what a reminder can name.
function wantedOf( { cards , isMine , instanceOf , mayName } , instance ) {
	const at = now();
	const due = [ ...cards ].filter( ( [ id , card ] ) => dayOf( card ) !== null && !card.done && clockOf( card ) > at && instanceOf( card ) === instance && isMine( id , card ) );
	due.sort( ( [ , a ] , [ , b ] ) => clockOf( a ) < clockOf( b ) ? -1 : 1 );
	return new Map( due.slice( 0 , MOST ).map( ( [ id , card ] ) => {
		const name = mayName( card ) ? String( card.title ?? "" ).slice( 0 , 1000 ) : "";
		return [ PREFIX + id , { card: id , at: clockOf( card ) , says: host.text( "due.says" ) , ...name && { name } } ];
	}));
}

const isSame = ( { input = {} , zone , paused } , wanted ) => !paused && zone === ( host.me.time_zone || "UTC" ) && [ "card" , "at" , "says" , "name" ].every( ( field ) => input[ field ] === wanted[ field ] );

async function listAll( where ) {
	const all = [];
	for ( let after; ; ) {
		const { items , next } = await host.schedules.list( { prefix: PREFIX , ...where , ...after && { after } } );
		all.push( ...items );
		if ( !next ) return all;
		after = next;
	}
}

// settle makes the reminders of one instance those that there should be.
async function settle( wanted , where ) {
	// Another device can have changed some since.
	for ( const one of await listAll( where ) ) {
		const input = wanted.get( one.name );
		if ( input && isSame( one , input ) ) wanted.delete( one.name );
		else if ( !input ) await host.schedules.delete( one.id , { ...where , undo: false } );
	}
	for ( const [ name , input ] of wanted ) {
		// It is no step of its own: after an undo of the card this looks again.
		await host.schedules.save( { ...where , name , label: input.says , lambda: "lambdas/remind" , at: input.at , zone: host.me.time_zone || "UTC" , collections: { cards: "read" } , input , undo: false } );
	}
}

// follow gives a function to call whenever a card may be another one. look gives the cards and who
// they are for, once nothing is being saved any more.
export function follow( look ) {
	let timer = 0;
	let isRunning = false;
	let isAgain = false;
	let known = null;

	async function run() {
		if ( isRunning ) {
			isAgain = true;
			return;
		}
		isRunning = true;
		try {
			do {
				isAgain = false;
				const found = await look();
				if ( !found || !host.isOnline ) return;
				// A reminder is made where its card is.
				const all = [ null , ...found.instances ].map( ( instance ) => [ instance , wantedOf( found , instance ) ] );
				const text = JSON.stringify( [ host.me.time_zone , ...all.map( ( [ instance , wanted ] ) => [ instance , ...wanted ] ) ] );
				if ( text === known ) continue;
				for ( const [ instance , wanted ] of all ) {
					try { await settle( wanted , instance ? { instance } : {} ); } catch ( error ) {
						// An instance where the app does not open has none, and the link can have ended.
						if ( !instance || !REFUSED.has( error.code ) ) throw error;
					}
				}
				known = text;
			} while ( isAgain );
		} catch {
			// Without a connection, or if one ran out in this moment. The next change looks again.
			known = null;
		} finally {
			isRunning = false;
		}
	}

	return () => {
		clearTimeout( timer );
		timer = setTimeout( run , WAIT );
	};
}
