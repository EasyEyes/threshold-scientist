import { initializeApp, type FirebaseOptions } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getDatabase } from "firebase/database";
import { getAuth } from "firebase/auth";

const firebaseConfig: FirebaseOptions = JSON.parse(
  process.env.FIREBASE_COMPILER_CONFIG!,
);

export const app = initializeApp(firebaseConfig);
export const analytics = firebaseConfig.measurementId
  ? getAnalytics(app)
  : undefined;
export const db = getDatabase(app);
export const auth = getAuth(app);
