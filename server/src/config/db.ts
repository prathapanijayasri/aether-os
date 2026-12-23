import mongoose from "mongoose";

const getMongoUri = (): string => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("Please define the MONGODB_URI environment variable inside server/.env");
  }
  return uri;
};

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

// Store the connection promise/state globally to prevent multiple connections during dev hot-reloads
declare global {
  var mongooseCache: MongooseCache | undefined;
}

if (!globalThis.mongooseCache) {
  globalThis.mongooseCache = { conn: null, promise: null };
}

const cached = globalThis.mongooseCache;

async function dbConnect() {
  if (cached.conn) {
    return cached.conn;
  }

  const mongoUri = getMongoUri();

  cached.promise = (async () => {
    const opts = {
      bufferCommands: false,
      family: 4,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    };
    console.log("Connecting to MongoDB...");
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        const m = await mongoose.connect(mongoUri, opts);
        console.log("MongoDB connected successfully.");
        return m;
      } catch (err: any) {
        if (attempt === 5) throw err;
        console.warn(`[MongoDB Retry ${attempt}/5] Retrying connection due to transient error: ${err?.name || "ConnectionError"}`);
        await new Promise((res) => setTimeout(res, 1500 * attempt));
      }
    }
    throw new Error("Failed to connect to MongoDB after 5 attempts");
  })();

  try {
    cached.conn = await cached.promise;
  } catch (e) {
    cached.promise = null;
    console.error("MongoDB connection error:", (e as any)?.name || "ConnectionError");
    throw e;
  }

  return cached.conn;
}

export default dbConnect;
