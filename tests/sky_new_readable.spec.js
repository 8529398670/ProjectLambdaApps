// Sky before the owner set up its collections.
import { expect , test } from "../../ProjectLambda/tests/browser/fixtures.js";
import { openSky , plain , ready , skyRepo } from "./sky_app.js";

test.use( { isReadable: true , isAlone: "sky new" , more: skyRepo() } );

test( "the page says what is missing, and works once it is there" , async ( { owner , context , host } ) => {
	await plain( context );
	const frame = await openSky( owner , host );
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
	await frame.getByRole( "button" , { name: "New zone" } ).click();
	await frame.getByLabel( "Name" ).fill( "Home" );
	await frame.getByRole( "button" , { name: "The middle of the map" } ).click();
	await frame.getByRole( "button" , { name: "Save" } ).click();
	await expect( frame.locator( "#message" ) ).toContainText( "The owner has to set up" );
	await ready( owner );
	await frame.getByRole( "button" , { name: "Save" } ).click();
	await expect( frame.locator( "#list-zones .row-button" ) ).toHaveText( [ /Home/ ] );
});
