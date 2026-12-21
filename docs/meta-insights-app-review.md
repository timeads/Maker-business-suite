Help me add two permissions to my Meta app and send them for App Review, so my
own business app can read how my Facebook and Instagram posts did. I'm signed
in to Facebook in this Chrome. Work in a new tab at
https://developers.facebook.com/apps and go step by step. Tell me what you see
before each change, and stop and ask me whenever something doesn't match these
notes. Meta's screens change often, so use these as the goal, not exact clicks.

THE GOAL
My app already has these permissions: pages_show_list,
pages_read_engagement, pages_manage_posts, instagram_basic,
instagram_content_publish, and possibly messaging and comment permissions.
Add these two, then request Advanced Access for them in App Review:

1. instagram_manage_insights
2. read_insights
   Our app signs in with "Facebook Login" and asks for the permissions itself. It
   does NOT use "Instagram Login" / Instagram API with Instagram Login. If Meta
   offers the instagram_business_* versions, those are the wrong ones. Use the
   Facebook Login versions above.

STEPS

1. Open the app I use for my business suite. If there is more than one app, show
   me the list and ask which one. Don't guess.
2. Check whether the app is in Development or Live mode and tell me which. Do not
   switch it.
3. Find where the app's permissions are set up. On newer dashboards this is
   "Use cases", then the use case for managing Pages / Instagram content, then
   "Customize" or "Permissions". On older ones it is "App Review", then
   "Permissions and Features". Add instagram_manage_insights and read_insights
   there ("Add" or "Request"). If Meta says one depends on another permission,
   tell me which. Add it only if it's already in the list above.
4. Stop here and tell me. I'll go to my app, open Social → Results and press
   "Allow post insights on Facebook". Facebook should ask me for the new
   permissions. Because I'm an admin of the app, this works before review.
   Wait until I say it worked.
5. Start an App Review request for Advanced Access to both permissions. For each
   one Meta asks how the app uses it. Use the words below. Change them only if
   Meta asks for something they don't cover, and show me any change first.
6. Meta will ask for a screen recording for each permission. Don't make or
   upload one yourself. Tell me exactly what it asks to be shown, and I'll
   record it. (The recording: sign in to the app, press "Allow post insights on
   Facebook", grant the permissions, then show the Results page with a post's
   reach, views, saves and shares.)
7. If Meta asks for a privacy policy address, data handling or business
   verification details, ask me. Don't fill those in.
8. Before pressing Submit, show me the whole request and wait for my yes.

WHAT TO WRITE FOR instagram_manage_insights
"Our app is a planning and scheduling tool for a small business's own social
media. The business connects its own Facebook Page and linked Instagram
professional account and publishes posts to them through our app. We use
instagram_manage_insights to read the insights (reach, views, saves, shares,
and Story replies) of media the business published through our app, and show
them to the business on a Results page beside each post, compared with its own
usual. We also use these figures, never anyone's personal information, to tell
the business which kinds of its own posts did best. We read only media
published from the connected account, only figures (no data about the people
who saw or engaged), and we never share them with anyone outside the business."

WHAT TO WRITE FOR read_insights
"Our app publishes posts to the business's own Facebook Page. We use
read_insights to read Page post insights (people reached, media views and
clicks) for posts the business published through our app, and show them on a
Results page beside each post, compared with the business's own usual. We read
only figures for the Page's own posts, nothing about individual people, and we
never share them outside the business."

DO NOT

- Change the app secret, the app ID, the redirect addresses or any other
  setting.
- Remove or change any permission that's already there.
- Switch the app between Development and Live.
- Add or remove people or roles on the app.
- Accept any terms or agreements without showing them to me first.
