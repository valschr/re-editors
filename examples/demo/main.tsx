import { render } from "preact";
import { Spreadsheet } from "../../src/index.ts";

render(<Spreadsheet height={480} />, document.getElementById("app")!);
