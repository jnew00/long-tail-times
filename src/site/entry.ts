/** The site Worker's entry: loads the blocklist the pages check death words against, then serves the app. */
import blocklistText from "../../builder/blocklist.txt";
import { useBlocklist } from "./death.ts";
import app from "./worker.tsx";

useBlocklist(blocklistText);

export default app;
