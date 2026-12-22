import { mkdir, copyFile } from "node:fs/promises";
const files=["index.html","styles.css","app.js","manifest.json","icon.svg"];
await mkdir("www",{recursive:true});
for(const file of files) await copyFile(file,"www/"+file);
console.log("Copied local web app to www/");
