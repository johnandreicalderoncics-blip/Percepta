import { createClient } from '@supabase/supabase-js';
import { getConfig } from './env.js';

let client = null;

// The ONLY place the service-role key is used. This client bypasses RLS and
// must never be imported by, or leaked to, the frontend bundle.
export const getDb = () => {
  if (!client) {
    const { supabaseUrl, supabaseServiceKey } = getConfig();
    client = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return client;
};
