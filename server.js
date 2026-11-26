require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const mqtt = require("mqtt");
const crypto = require("crypto");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "development-only-change-this-secret";
const mongoReady = () => mongoose.connection.readyState === 1;

const userSchema = new mongoose.Schema({
  name: {type:String, required:true, trim:true},
  email: {type:String, required:true, unique:true, lowercase:true, trim:true},
  passwordHash: {type:String, required:true},
  role: {type:String, enum:["admin","operator","viewer"], default:"operator"}
}, {timestamps:true});

const boreholeSchema = new mongoose.Schema({
  code:{type:String,required:true,unique:true,trim:true},
  name:{type:String,required:true,trim:true},
  location:{type:String,default:"Campus"},
  deviceToken:{type:String,required:true,unique:true},
  capacityCm:{type:Number,default:300},
  lowThreshold:{type:Number,default:25},
  latestLevel:{type:Number,default:null},
  latestDistance:{type:Number,default:null},
  lastSeen:{type:Date,default:null},
  status:{type:String,enum:["online","offline"],default:"offline"}
}, {timestamps:true});

const readingSchema = new mongoose.Schema({
  borehole:{type:mongoose.Schema.Types.ObjectId,ref:"Borehole",required:true,index:true},
  levelPercent:{type:Number,required:true,min:0,max:100},
  levelCm:{type:Number,required:true,min:0},
  distanceCm:{type:Number,required:true,min:0},
  measuredAt:{type:Date,default:Date.now,index:true},
  source:{type:String,enum:["device","simulator"],default:"device"}
}, {timestamps:true});

const alertSchema = new mongoose.Schema({
  borehole:{type:mongoose.Schema.Types.ObjectId,ref:"Borehole",required:true},
  type:{type:String,enum:["LOW_LEVEL","OVERFLOW","DEVICE_OFFLINE"],required:true},
  message:{type:String,required:true},
  acknowledged:{type:Boolean,default:false},
  createdAt:{type:Date,default:Date.now}
});

const User = mongoose.model("User", userSchema);
const Borehole = mongoose.model("Borehole", boreholeSchema);
const Reading = mongoose.model("Reading", readingSchema);
const Alert = mongoose.model("Alert", alertSchema);

function auth(req,res,next){
  const token=(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
  if(!token) return res.status(401).json({error:"Please sign in."});
  try { req.user=jwt.verify(token,JWT_SECRET); next(); }
  catch { return res.status(401).json({error:"Session expired. Please sign in again."}); }
}
function adminOnly(req,res,next){
  if(req.user.role!=="admin") return res.status(403).json({error:"Administrator permission required."});
  next();
}
function sign(user){
  return jwt.sign({id:user._id,name:user.name,email:user.email,role:user.role},JWT_SECRET,{expiresIn:"7d"});
}
async function recordReading(borehole, payload, source="device"){
  const distance=Number(payload.distanceCm);
  if(!Number.isFinite(distance) || distance<0) throw new Error("Invalid distanceCm.");
  const capacity=Number(borehole.capacityCm)||300;
  const levelCm=Math.max(0,Math.min(capacity,capacity-distance));
  const percent=Math.max(0,Math.min(100,(levelCm/capacity)*100));
  const supplied=payload.levelPercent;
  const finalPercent=Number.isFinite(Number(supplied)) ? Math.max(0,Math.min(100,Number(supplied))) : percent;
  const reading=await Reading.create({borehole:borehole._id,levelPercent:Number(finalPercent.toFixed(1)),levelCm:Number((capacity*finalPercent/100).toFixed(1)),distanceCm,measuredAt:payload.measuredAt?new Date(payload.measuredAt):new Date(),source});
  borehole.latestLevel=reading.levelPercent;
  borehole.latestDistance=reading.distanceCm;
  borehole.lastSeen=new Date();
  borehole.status="online";
  await borehole.save();
  if(reading.levelPercent<=borehole.lowThreshold){
    await Alert.create({borehole:borehole._id,type:"LOW_LEVEL",message:`${borehole.name} is low (${reading.levelPercent}%).`});
  } else if(reading.levelPercent>=95){
    await Alert.create({borehole:borehole._id,type:"OVERFLOW",message:`${borehole.name} is near full (${reading.levelPercent}%).`});
  }
  return reading;
}

app.get("/api/health",(req,res)=>res.json({ok:true,database:mongoReady()?"connected":"disconnected"}));

app.post("/api/auth/register",async(req,res)=>{
  try{
    const {name,email,password}=req.body||{};
    if(!name||!email||!password||String(password).length<8) return res.status(400).json({error:"Enter your name, email and a password of at least 8 characters."});
    if(!mongoReady()) return res.status(503).json({error:"Database is not connected yet."});
    if(await User.findOne({email:String(email).toLowerCase()})) return res.status(409).json({error:"An account with this email already exists."});
    const user=await User.create({name,email,passwordHash:await bcrypt.hash(password,12),role:"operator"});
    res.status(201).json({token:sign(user),user:{name:user.name,email:user.email,role:user.role}});
  }catch(e){res.status(500).json({error:"Could not create account."});}
});
app.post("/api/auth/login",async(req,res)=>{
  try{
    const user=await User.findOne({email:String(req.body.email||"").toLowerCase()});
    if(!user || !(await bcrypt.compare(req.body.password||"",user.passwordHash))) return res.status(401).json({error:"Incorrect email or password."});
    res.json({token:sign(user),user:{name:user.name,email:user.email,role:user.role}});
  }catch(e){res.status(503).json({error:"Database is unavailable."});}
});
app.get("/api/auth/me",auth,(req,res)=>res.json({user:req.user}));

app.get("/api/boreholes",auth,async(req,res)=>{
  const rows=await Borehole.find().sort({code:1}).lean();
  res.json(rows.map(({deviceToken,...b})=>b));
});
app.post("/api/boreholes",auth,adminOnly,async(req,res)=>{
  try{
    const {code,name,location,capacityCm,lowThreshold}=req.body;
    if(!code||!name) return res.status(400).json({error:"Borehole code and name are required."});
    const deviceToken=crypto.randomBytes(24).toString("hex");
    const b=await Borehole.create({code,name,location,capacityCm,lowThreshold,deviceToken});
    res.status(201).json({borehole:{id:b._id,code:b.code,name:b.name,location:b.location},deviceToken});
  }catch(e){res.status(400).json({error:"Could not add borehole. Check that its code is unique."});}
});
app.get("/api/boreholes/:id/readings",auth,async(req,res)=>{
  const limit=Math.min(200,Math.max(1,Number(req.query.limit)||40));
  const rows=await Reading.find({borehole:req.params.id}).sort({measuredAt:-1}).limit(limit).lean();
  res.json(rows.reverse());
});
app.get("/api/summary",auth,async(req,res)=>{
  const [total,online,alerts,latest]=await Promise.all([
    Borehole.countDocuments(),Borehole.countDocuments({status:"online"}),
    Alert.countDocuments({acknowledged:false}),
    Reading.findOne().sort({measuredAt:-1}).lean()
  ]);
  res.json({total,online,offline:total-online,activeAlerts:alerts,lastReadingAt:latest?.measuredAt||null});
});
app.get("/api/alerts",auth,async(req,res)=>{
  const rows=await Alert.find().populate("borehole","code name location").sort({createdAt:-1}).limit(100).lean();
  res.json(rows);
});
app.patch("/api/alerts/:id/acknowledge",auth,async(req,res)=>{
  const a=await Alert.findByIdAndUpdate(req.params.id,{acknowledged:true},{new:true});
  if(!a) return res.status(404).json({error:"Alert not found."});
  res.json({ok:true});
});

// Device endpoint: send x-device-token header and distanceCm in JSON body.
app.post("/api/telemetry",async(req,res)=>{
  try{
    const token=req.headers["x-device-token"];
    if(!token) return res.status(401).json({error:"Missing device token."});
    const b=await Borehole.findOne({deviceToken:token});
    if(!b) return res.status(401).json({error:"Invalid device token."});
    const reading=await recordReading(b,req.body||"device");
    res.status(201).json({ok:true,reading:{levelPercent:reading.levelPercent,levelCm:reading.levelCm,distanceCm:reading.distanceCm,measuredAt:reading.measuredAt}});
  }catch(e){res.status(400).json({error:e.message||"Invalid telemetry."});}
});

// Admin demo endpoint: creates sample data so the dashboard can be demonstrated without hardware.
app.post("/api/demo/seed",auth,adminOnly,async(req,res)=>{
  try{
    const samples=[
      ["NSUK-01","Computer Science Tank","Main campus",300,82],
      ["NSUK-02","Hostel Block A","Student hostels",300,18],
      ["NSUK-03","Science Laboratory Tank","Science complex",250,96],
      ["NSUK-04","Library Reservoir","Library area",280,64],
      ["NSUK-05","Staff Quarters Tank","Staff quarters",300,48]
    ];
    for(let i=0;i<samples.length;i++){
      const [code,name,location,capacity,level]=samples[i];
      let b=await Borehole.findOne({code});
      if(!b) b=await Borehole.create({code,name,location,capacityCm:capacity,lowThreshold:25,deviceToken:crypto.randomBytes(24).toString("hex")});
      await recordReading(b,{distanceCm:capacity*(1-level/100),levelPercent:level},"simulator");
    }
    res.json({ok:true,message:"Five demonstration boreholes and readings are ready."});
  }catch(e){res.status(500).json({error:"Could not create demo data."});}
});
app.post("/api/demo/tick",auth,adminOnly,async(req,res)=>{
  const nodes=await Borehole.find();
  if(!nodes.length) return res.status(400).json({error:"Add demo boreholes first."});
  for(const b of nodes){
    const current=Number(b.latestLevel??50);
    const next=Math.max(5,Math.min(99,current+(Math.random()*12-6)));
    await recordReading(b,{distanceCm:b.capacityCm*(1-next/100),levelPercent:Number(next.toFixed(1))},"simulator");
  }
  res.json({ok:true,message:`Updated ${nodes.length} simulated nodes.`});
});

async function start(){
  if(process.env.MONGODB_URI){
    try{
      await mongoose.connect(process.env.MONGODB_URI);
      console.log("MongoDB connected");
      if(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD){
        const exists=await User.findOne({email:process.env.ADMIN_EMAIL.toLowerCase()});
        if(!exists) await User.create({name:process.env.ADMIN_NAME||"Administrator",email:process.env.ADMIN_EMAIL,passwordHash:await bcrypt.hash(process.env.ADMIN_PASSWORD,12),role:"admin"});
      }
    }catch(e){console.error("MongoDB connection failed:",e.message);}
  } else console.warn("MONGODB_URI is not configured. Add it to .env before using the app.");
  if(process.env.MQTT_URL){
    const client=mqtt.connect(process.env.MQTT_URL,{username:process.env.MQTT_USERNAME,password:process.env.MQTT_PASSWORD});
    client.on("connect",()=>{console.log("MQTT connected");client.subscribe("boreholes/+/telemetry");});
    client.on("message",async(topic,buf)=>{
      try{
        const code=topic.split("/")[1];
        const payload=JSON.parse(buf.toString());
        const b=await Borehole.findOne({code});
        if(b) await recordReading(b,payload,"device");
      }catch(e){console.error("MQTT message rejected:",e.message);}
    });
  }
  app.listen(PORT,()=>console.log(`BoreholeWatch running on port ${PORT}`));
}
start();
