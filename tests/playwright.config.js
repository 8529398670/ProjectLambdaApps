// The settings of the host's own browser tests, with the apps of this repo.
import path from "node:path";
import shared from "../../ProjectLambda/tests/browser/playwright.config.js";

const root = path.join( import.meta.dirname , ".." );

export default {
	...shared,
	testDir: import.meta.dirname,
	use: { ...shared.use , more: { name: "apps" , folder: root , apps: [ "todo" , "slides" , "uno" ].map( ( name ) => path.join( root , `setup/${name}.yaml` ) ) , pages: [ "/todo" , "/slides" , "/uno" ] } },
};
