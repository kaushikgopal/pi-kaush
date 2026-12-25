import { discoverAgents } from "../../../../extensions/pi-simple-subagents/src/_definition.ts";
const r = discoverAgents(process.argv[2], "user");
console.log(JSON.stringify(r.agents.map((a) => a.name)));
