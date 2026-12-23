import mongoose from "mongoose";
import "dotenv/config";

const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/pkos";

async function checkUsers() {
  console.log(`\nConnecting to: ${MONGODB_URI}\n`);
  await mongoose.connect(MONGODB_URI);
  console.log("✅ Connected to MongoDB\n");

  const db = mongoose.connection.db;
  const users = await db.collection("users").find({}).toArray();

  if (users.length === 0) {
    console.log("⚠️  No users found in the 'users' collection.");
  } else {
    console.log(`✅ Found ${users.length} user(s):\n`);
    users.forEach((u, i) => {
      console.log(`--- User ${i + 1} ---`);
      console.log(`  _id      : ${u._id}`);
      console.log(`  clerkId  : ${u.clerkId}`);
      console.log(`  email    : ${u.email}`);
      console.log(`  name     : ${u.name}`);
      console.log(`  createdAt: ${u.createdAt}`);
      console.log("");
    });
  }

  await mongoose.disconnect();
  console.log("Disconnected.\n");
}

checkUsers().catch((err) => {
  console.error("❌ Error:", err.message);
  process.exit(1);
});
