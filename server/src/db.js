import { createClient } from '@supabase/supabase-js';
import { getConfig } from './env.js';

let client = null;

export const getDb = () => {
  if (!client) {
    const { supabaseUrl, supabaseServiceKey } = getConfig();
    client = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return client;
};

export const setDbForTests = (fake) => {
  client = fake;
};
