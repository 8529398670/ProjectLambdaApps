// Writes the zones of people. Only lambdas write that collection, because watch-sky works for everybody
// and has to read all of it. Each zone is seen by its person alone.

const MOST_ZONES = 20;
const USUAL = { radius: 2000 , minutes: 3 , below: 0 , is_on: true , follows: false };

const fail = ( code , message , status = 400 ) => Object.assign( new Error( message ) , { code , status } );
const gone = () => fail( "not_found" , "There is no such zone." , 404 );

// read gives what a zone has, or null.
async function read( id ) {
	try {
		return ( await host.call( "docs.get" , { collection: "zones" , id } ) ).data;
	} catch ( error ) {
		if ( error.code === "not_found" ) return null;
		throw error;
	}
}

// own gives a zone of the caller. One of somebody else is not there.
async function own( caller , id ) {
	const zone = await read( id );
	if ( zone?.account !== caller.id ) throw gone();
	return zone;
}

const isSame = ( one , other ) => {
	if ( !one || !other ) return !one && !other;
	const names = new Set( [ ...Object.keys( one ) , ...Object.keys( other ) ] );
	return [ ...names ].every( ( name ) => one[ name ] === other[ name ] );
};

async function save( caller , { zone: id , action: _ , ...given } ) {
	const before = id ? await own( caller , id ) : null;
	const after = { ...USUAL , ...before , ...given , account: caller.id };
	after.name = String( after.name ?? "" ).trim();
	if ( !after.name ) throw fail( "no_name" , "A zone needs a name." );
	if ( after.follows ) {
		delete after.lat;
		delete after.lon;
	} else if ( !Number.isFinite( after.lat ) || !Number.isFinite( after.lon ) ) {
		throw fail( "no_place" , "A zone needs a place, or has to go with the person." );
	}
	if ( id ) {
		await host.call( "docs.replace" , { collection: "zones" , id , data: after } );
		return { zone: id , before , after };
	}
	const { count } = await host.call( "docs.query" , { collection: "zones" , where: { field: "account" , op: "is" , value: caller.id } , limit: 1 , count: true } );
	if ( count >= MOST_ZONES ) throw fail( "too_many" , `One person can have ${MOST_ZONES} zones.` );
	const made = await host.call( "docs.create" , { collection: "zones" , data: after , seen_by: [ caller.id ] } );
	return { zone: made.id , before: null , after };
}

async function remove( caller , id ) {
	const before = await own( caller , id ?? "-" );
	await host.call( "docs.delete" , { collection: "zones" , id } );
	return { zone: id , before , after: null };
}

// look lets watch-sky know for a minute that somebody has the map open. Where they are is nowhere else.
async function look( caller , { lat , lon } ) {
	const place = Number.isFinite( lat ) && Number.isFinite( lon ) ? { lat , lon } : null;
	await host.call( "docs.replace" , { collection: "aircraft" , id: `look.${caller.id}` , create: true , data: { account: caller.id , place } } );
	return {};
}

// takeBack makes a zone what it was before a call, or after it again.
async function takeBack( caller , { direction , result } ) {
	const { zone: id , before , after } = result ?? {};
	if ( !id ) return {};
	const [ from , to ] = direction === "undo" ? [ after , before ] : [ before , after ];
	if ( ( from ?? to )?.account !== caller.id ) throw gone();
	const now = await read( id );
	// The host can ask twice.
	if ( isSame( now , to ) ) return {};
	if ( !isSame( now , from ) ) throw fail( "moved_on" , "The zone was changed since." , 409 );
	if ( !to ) await host.call( "docs.delete" , { collection: "zones" , id } );
	else {
		if ( !now ) await host.call( "docs.restore" , { collection: "zones" , id } );
		await host.call( "docs.replace" , { collection: "zones" , id , data: to } );
	}
	return {};
}

export default async ( input , { caller } ) => {
	if ( input.action === "check" ) return {};
	if ( !caller?.id || [ "viewer" , "visitor" , "webhook" ].includes( caller.role ) ) throw fail( "read_only" , "You can only look at things here." , 403 );
	// The host calls it in this way to take back an action, or to do it again.
	if ( input.direction ) return takeBack( caller , input );
	if ( input.action === "save" ) return save( caller , input );
	if ( input.action === "delete" ) return remove( caller , input.zone );
	return look( caller , input );
};
