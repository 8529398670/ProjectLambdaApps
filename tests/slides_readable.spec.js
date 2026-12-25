// The slides of videos that the host can read, which the owner has signed.
import { addVideo , expectSlides , exportBoth , lecture , LONGER , openSlides , stopInTheMiddle , test } from "./slides.js";

test.use( { isReadable: true } );

test( "a video becomes the same slides" , async ( { owner } ) => {
	const frame = await openSlides( owner );
	await addVideo( frame , lecture().file );
	await expectSlides( frame );
} );

test( "the host stops in the middle, and the job goes on by itself" , async ( { owner , host } ) => {
	await expectSlides( await stopInTheMiddle( owner , host ) , lecture( LONGER ) );
} );

test( "slides become the same files" , async ( { owner } ) => {
	test.slow();
	await exportBoth( owner );
} );
