import sharp from "sharp";
import { mkdir, rm } from "node:fs/promises";
const sizes={mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192};
for(const [density,size] of Object.entries(sizes)){
 const dir="android/app/src/main/res/mipmap-"+density;
 await mkdir(dir,{recursive:true});
 for(const name of ["ic_launcher","ic_launcher_round"]){
  await sharp("icon.svg").resize(size,size,{fit:"contain"}).png().toFile(dir+"/"+name+".png");
 }
}
for(const file of ["android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml","android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml"]){
 try{await rm(file)}catch(error){if(error.code!=="ENOENT")throw error;}
}
console.log("Generated custom SMART AUDIO STUDIO Android launcher icons.");
