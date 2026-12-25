// Where the realtime connection goes.
//
// Leave this empty to use Kerfuffle's own relay. That covers both the public
// website and playing on your home Wi-Fi (npm start).
//
// Optional: a Supabase project's URL and its *publishable* (anon) key switch
// to Supabase Realtime instead. No database tables are used.
window.KERFUFFLE_CONFIG = {
  supabaseUrl: '',
  supabaseKey: '',
};
