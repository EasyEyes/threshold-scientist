import { initializeApp, type FirebaseOptions } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getDatabase } from "firebase/database";
import { getAuth } from "firebase/auth";

const compilerConfig = process.env.FIREBASE_COMPILER_CONFIG;
const firebaseConfig: FirebaseOptions = compilerConfig
  ? JSON.parse(compilerConfig)
  : {
      apiKey: process.env.FIREBASE_API_KEY,
      authDomain: "easyeyes-compiler.firebaseapp.com",
      projectId: "easyeyes-compiler",
      storageBucket: "easyeyes-compiler.appspot.com",
      messagingSenderId: "930762152800",
      appId: "1:930762152800:web:5c8228f0e264df736d9c05",
      measurementId: "G-J3MKPYWSCR",
      databaseURL: process.env.FIREBASE_DATABASE_URL,
    };

export const app = initializeApp(firebaseConfig);
export const analytics = firebaseConfig.measurementId
  ? getAnalytics(app)
  : undefined;
export const db = getDatabase(app);
export const auth = getAuth(app);
