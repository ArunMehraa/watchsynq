const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

Deno.serve(request => request.method === 'OPTIONS'
  ? new Response(null, { status: 204, headers })
  : Response.json({ error: 'YouTube account connections have been retired.' }, { status: 410, headers }))
