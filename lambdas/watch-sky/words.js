// What a notification says.

const WAYS = [ "north" , "north-east" , "east" , "south-east" , "south" , "south-west" , "west" , "north-west" ];

function when( seconds ) {
	if ( seconds < 15 ) return "now";
	if ( seconds < 90 ) return `in ${Math.round( seconds / 10 ) * 10} seconds`;
	return `in ${Math.round( seconds / 60 )} minutes`;
}

const grouped = ( number ) => String( number ).replace( /\B(?=(\d{3})+$)/g , "," );

export function words( { zone , aircraft , after , feet , from } ) {
	const parts = [ aircraft.type , from !== null && `from the ${WAYS[ Math.round( from / 45 ) % 8 ]}` , feet !== null && `at ${grouped( Math.round( feet / 100 ) * 100 )} feet` ];
	return { title: `${aircraft.name} over ${zone.name || "your zone"} ${when( after )}` , text: parts.filter( Boolean ).join( ", " ) };
}
