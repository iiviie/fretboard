# The keys of the Rock Corpus songs

Each of the 183 songs Fretboard has from the Rock Corpus ([sources.md](sources.md)), the key it is shown in, and who besides the corpus says what the record sounds in. Gathered on 1 and 2 January 2027. Nobody listened: no recording was downloaded.

- **measured**: AcousticBrainz (CC0) keeps, for copies of records people own, how strong each third of a half step is over the whole song, and how the copy is tuned. The chords shown here were laid over that at all twelve pitches; what is given is how far the best place lies from the key shown, in half steps, and how well it fits (1 is exactly). Where a copy's sum is spoilt by one false note (F, loud in many of them), that note was left out. A copy can run faster or slower than another; where that matters, its tempo was compared with the corpus's bar times. At first only the first three files of an entry were read. That went wrong once: for Blowin' in the Wind those three are a half step lower than 244 of the other 248, and the song stood in Db for a while. So up to six files of every song were read after that, and many more of the three songs that are moved.
- **Wikipedia**: what the song's article says. Another name for the same notes (D minor for F) is no difference.
- **from memory**: no source was found that says it. It is what the program that wrote this table knew, and no proof.
- **nobody found but the corpus**: its two authors agree with each other, that is all.

What was wrong is put right in `data/rock-corrections.json`, with the reason: three keys (Billie Jean, Every Breath You Take, In the Still of the Nite), and five songs taken from the corpus's second author (A Day in the Life, California Love, Dream On, Enter Sandman, You've Lost That Lovin' Feelin').

Of the 32 songs on which the two authors have less than 90 of 100 chords (by time) with the same root, 28 could be measured. The second author's version was taken where they agree on less than 80 and his chords fit the measurement better by more than 0.05. Enter Sandman couldn't be measured; the choice there is from memory of its chorus.

No song was left out. Nearest to that: The Message, You Really Got Me, Everyday People and the coda of Layla lie about halfway between two keys, and the six that say "nobody found".

| Song | By | Shown in | The record | |
| --- | --- | --- | --- | --- |
| 1999 | Prince | F | [measured](https://acousticbrainz.org/d2c83920-6066-48f4-88d6-2ad6f469ecf4) 0.1 over it (0.72) |  |
| All Along the Watchtower | The Jimi Hendrix Experience | Cm | [measured](https://acousticbrainz.org/44f896ea-fba6-4471-b85b-1f3206893c7d) 0.2 over it (0.74) |  |
| All Apologies | Nirvana | Db | [measured](https://acousticbrainz.org/2c63fb30-c71b-4b09-9554-0b4a657aec9b) at that pitch (0.95) |  |
| All I Have to Do Is Dream | The Everly Brothers | E | [measured](https://acousticbrainz.org/281fca0e-0e2d-4e9b-84b0-a6e82705da61) 0.1 under it (0.92) |  |
| Anarchy in the U.K. | Sex Pistols | C | [measured](https://acousticbrainz.org/1f5d0031-53e0-4050-92dd-4b7657c01d27) 0.3 over it (0.85) |  |
| Back in Black | AC/DC | E | [measured](https://acousticbrainz.org/ef71afb6-5e51-41df-999b-9e7c7306063a) at that pitch (0.76) |  |
| Be-Bop-A-Lula | Gene Vincent | E | [measured](https://acousticbrainz.org/cc2196b6-b1ed-4c31-b008-722e0bbd2cfd) 0.1 over it (0.79) |  |
| Billie Jean | Michael Jackson | F#m | [measured](https://acousticbrainz.org/f980fc14-e29b-481d-ad3a-5ed9b4ab6340) 0.3 over it (0.79); [Wikipedia](https://en.wikipedia.org/wiki/Billie_Jean): F♯ minor | was Gm; 73 of 75 files |
| Bitter Sweet Symphony | The Verve | E | [measured](https://acousticbrainz.org/2368c9ec-8300-4eb1-b7b7-14362db5401a) at that pitch, another length (0.92) |  |
| Bizarre Love Triangle | New Order | Bb | [measured](https://acousticbrainz.org/47a12619-bf80-44b2-a396-795d3c6ed379) at that pitch (0.81) |  |
| Blitzkrieg Bop | The Ramones | A | from memory: A |  |
| Blowin' in the Wind | Bob Dylan | D | [measured](https://acousticbrainz.org/00e37446-2e4c-409a-a8a1-ed94f1b01a57) 0.2 under it (0.95) | 244 of the entry's 251 files; the first three are a half step lower |
| Blue Suede Shoes | Carl Perkins | A | from memory: A |  |
| Blueberry Hill | Fats Domino | B | from memory: B |  |
| Bo Diddley | Bo Diddley | G | nobody found but the corpus |  |
| Bohemian Rhapsody | Queen | Eb | [measured](https://acousticbrainz.org/b1a9c0e9-d987-4042-ae91-78d6a3267d69) 0.2 under it (0.94); [Wikipedia](https://en.wikipedia.org/wiki/Bohemian_Rhapsody): B♭, E♭, A and F major |  |
| Born to Run | Bruce Springsteen | E | [measured](https://acousticbrainz.org/7ada2178-c1db-4a24-9760-810681e95308) at that pitch (0.91); [Wikipedia](https://en.wikipedia.org/wiki/Born_to_Run_%28song%29): E major |  |
| Both Sides Now | Joni Mitchell | Gb | [measured](https://acousticbrainz.org/2d99fbc8-d2a0-43cb-976f-7358a3c35cfd) at that pitch (0.92); [Wikipedia](https://en.wikipedia.org/wiki/Both_Sides,_Now): F♯ major |  |
| The Boxer | Simon & Garfunkel | B | [measured](https://acousticbrainz.org/645acbbc-ffb9-4383-affa-6d5cfb052a32) 0.3 over it (0.92) |  |
| Bridge over Troubled Water | Simon & Garfunkel | Eb | [measured](https://acousticbrainz.org/a99c39dd-3bb1-4021-be2e-ecc6c6db8351) at that pitch (0.91); [Wikipedia](https://en.wikipedia.org/wiki/Bridge_over_Troubled_Water_%28song%29): E♭ major |  |
| Brown Eyed Girl | Van Morrison | G | [measured](https://acousticbrainz.org/d636857f-afca-434e-8d2c-56a61bcdd97c) 0.1 over it (0.81) |  |
| California Dreamin' | The Mamas & the Papas | C#m | [measured](https://acousticbrainz.org/0d03f94c-ea55-4b77-b4b4-7b42d993d473) 0.3 over it (0.84) |  |
| California Girls | The Beach Boys | B | [measured](https://acousticbrainz.org/25261459-0ded-4758-9e23-2a7d821d1618) 0.4 under it (0.89) |  |
| California Love | Dr. Dre & 2Pac | Gm | [measured](https://acousticbrainz.org/597ceb08-5678-40e6-8f51-f478c7a67625) at that pitch (0.77); [Wikipedia](https://en.wikipedia.org/wiki/California_Love): G minor | the second author's version |
| Cathy's Clown | The Everly Brothers | G | [measured](https://acousticbrainz.org/654bf6dc-850b-4855-94ee-4b84b3c79580) at that pitch, another length (0.86) |  |
| A Change Is Gonna Come | Sam Cooke | Bb | [measured](https://acousticbrainz.org/2f82aad5-728a-4094-b266-a201e065390d) at that pitch (0.93) |  |
| Changes | David Bowie | C | [measured](https://acousticbrainz.org/e7b022c5-bce7-4bee-8136-7889af2f4162) at that pitch (0.84); [Wikipedia](https://en.wikipedia.org/wiki/Changes_%28David_Bowie_song%29): opens on C major 7 |  |
| Come As You Are | Nirvana | Em | [measured](https://acousticbrainz.org/70ac6733-068f-4613-b06b-bea17cfbcc30) 0.1 over it (0.83); [Wikipedia](https://en.wikipedia.org/wiki/Come_as_You_Are_%28Nirvana_song%29): E minor |  |
| Crazy | Patsy Cline | Bb | [measured](https://acousticbrainz.org/c27bebb2-ba64-429e-ae24-5aa51041fe47) at that pitch (0.76); [Wikipedia](https://en.wikipedia.org/wiki/Crazy_%28Willie_Nelson_song%29): B♭, ends in B |  |
| Crying | Roy Orbison | D | [measured](https://acousticbrainz.org/b5338212-52dc-4d13-b482-f1f13bcf2b27) at that pitch (0.83) |  |
| Da Doo Ron Ron | The Crystals | Eb | from memory: Eb |  |
| Dancing in the Street | Martha & the Vandellas | E | [measured](https://acousticbrainz.org/3ca7d966-fa3e-40e0-8ac8-d25ddf5aabef) at that pitch (0.86) |  |
| Dancing Queen | ABBA | A | [measured](https://acousticbrainz.org/a502f559-f70c-4e0d-a5e5-e0cc319d0bd7) at that pitch (0.90) |  |
| A Day in the Life | The Beatles | G | [measured](https://acousticbrainz.org/4c34dc89-435c-43c4-bf83-f56186a95bae) at that pitch (0.93) | the second author's version; the middle is in E |
| Don't Worry Baby | The Beach Boys | E | [measured](https://acousticbrainz.org/e6398c9a-76b3-4972-869a-fee30d734cee) at that pitch (0.89); [Wikipedia](https://en.wikipedia.org/wiki/Don't_Worry_Baby): E, then F♯ major |  |
| Dream On | Aerosmith | Fm | [measured](https://acousticbrainz.org/e135871f-0fed-4683-90e3-ebbe435fbe4e) 0.1 over it (0.95) | the second author's version |
| Earth Angel | The Penguins | Ab | [Wikipedia](https://en.wikipedia.org/wiki/Earth_Angel): A♭ major |  |
| Eleanor Rigby | The Beatles | Em | [measured](https://acousticbrainz.org/424c10aa-a857-4dc6-872e-2a8fb0b707f3) at that pitch (0.94); [Wikipedia](https://en.wikipedia.org/wiki/Eleanor_Rigby): E minor |  |
| Enter Sandman | Metallica | Em | [Wikipedia](https://en.wikipedia.org/wiki/Enter_Sandman): E minor, chorus up to F♯ | the second author's version |
| Every Breath You Take | The Police | Ab | [measured](https://acousticbrainz.org/3e19df7a-3f9a-4d42-adbf-31867646f602) 0.4 over it (0.79); [Wikipedia](https://en.wikipedia.org/wiki/Every_Breath_You_Take): A♭ major | was A |
| Everyday People | Sly & the Family Stone | G | [measured](https://acousticbrainz.org/4fe59a92-33bf-4571-8c8f-16358dc7e8b6) 0.5 over it (0.86) | between G and Ab |
| Fake Plastic Trees | Radiohead | A | [measured](https://acousticbrainz.org/1e73e7a6-7378-46e5-97a7-2c299c656a29) at that pitch (0.90) |  |
| Family Affair | Sly & the Family Stone | F | [measured](https://acousticbrainz.org/e007b469-f424-490b-b3f2-ff21f12d1989) at that pitch (0.86); [Wikipedia](https://en.wikipedia.org/wiki/Family_Affair_%28Sly_and_the_Family_Stone_song%29): D minor |  |
| Fast Car | Tracy Chapman | A | [measured](https://acousticbrainz.org/883821fc-9bbc-4e04-be79-b4b12c4c4a4e) at that pitch (0.82) |  |
| Folsom Prison Blues | Johnny Cash | F | [measured](https://acousticbrainz.org/73ddec7a-f259-4942-a9b2-a7b928b0f593) 0.5 over it (0.75) | another copy lies 0.2 under F |
| For What It's Worth | Buffalo Springfield | E | from memory: E |  |
| Fortunate Son | Creedence Clearwater Revival | G | [measured](https://acousticbrainz.org/e5178630-952b-486e-bb67-559c62f1b3db) 0.3 under it (0.91) |  |
| Foxey Lady | The Jimi Hendrix Experience | F#m | from memory: F#m |  |
| Free Fallin' | Tom Petty | F | [measured](https://acousticbrainz.org/1b293a16-dd40-4b0c-8bea-956bb22bf399) at that pitch (0.96) |  |
| Georgia on My Mind | Ray Charles | G | from memory: G |  |
| Gimme Shelter | The Rolling Stones | Db | [measured](https://acousticbrainz.org/6e1930ed-5be2-499e-9a6f-9202202f18a3) at that pitch (0.75) |  |
| Go Your Own Way | Fleetwood Mac | F | [measured](https://acousticbrainz.org/66908b7f-050f-4e8d-82b0-a768a3d80c63) 0.3 over it (0.93) |  |
| God Only Knows | The Beach Boys | E | [measured](https://acousticbrainz.org/e69ad76d-d2c0-4981-a39b-78d8794c7f0d) at that pitch (0.90); [Wikipedia](https://en.wikipedia.org/wiki/God_Only_Knows): E or A major |  |
| God Save the Queen | The Sex Pistols | A | [measured](https://acousticbrainz.org/72512497-2218-484e-b5b4-c0d6b50c539f) 0.1 under it (0.95) |  |
| Good Golly, Miss Molly | Little Richard | G | [measured](https://acousticbrainz.org/ea964028-057c-4824-8df5-a1f9ec54ee0a) at that pitch (0.84) |  |
| Good Vibrations | The Beach Boys | Bb | [measured](https://acousticbrainz.org/9b74da39-d26b-4cdb-9e49-546df634fd5d) 0.1 under it (0.80); [Wikipedia](https://en.wikipedia.org/wiki/Good_Vibrations): E♭ minor, G♭ major |  |
| Great Balls Of Fire | Jerry Lee Lewis | C | [measured](https://acousticbrainz.org/1716fa38-37cf-4391-a1af-8e10f63c0b40) at that pitch (0.69) |  |
| Hallelujah | Jeff Buckley | C | [measured](https://acousticbrainz.org/da1308d1-6037-4ba1-b6fc-a643a4201140) at that pitch (0.92) |  |
| Heartbreak Hotel | Elvis Presley | E | [measured](https://acousticbrainz.org/35a80fe5-10d1-4ab3-94a9-9d21fef795cf) 0.2 under it (0.83) |  |
| Heroes | David Bowie | D | [Wikipedia](https://en.wikipedia.org/wiki/"Heroes"_%28David_Bowie_song%29): D |  |
| Hey Jude | The Beatles | F | [measured](https://acousticbrainz.org/2bc34fa0-e20f-4a1a-8a00-c7c672c40a6e?n=1) 0.1 under it (0.88) | the second of the entry's two files, as long as the record; the first is another, short one |
| Hot Stuff | Donna Summer | Gm | [measured](https://acousticbrainz.org/edade689-702e-4f66-9d0a-6d6af776acf8) at that pitch (0.90) |  |
| Hotel California | The Eagles | Bm | [Wikipedia](https://en.wikipedia.org/wiki/Hotel_California): B minor |  |
| Hound Dog | Elvis Presley | C | from memory: C |  |
| House of the Rising Sun | The Animals | Am | [measured](https://acousticbrainz.org/1c4f7312-2f9f-4188-93c9-00971318f92c) at that pitch (0.91) |  |
| I Believe I Can Fly | R. Kelly | C | [measured](https://acousticbrainz.org/04f6e7af-ab3c-4142-ba48-d4c5445a2770) at that pitch (0.84) |  |
| I Can't Make You Love Me | Bonnie Raitt | Bb | [measured](https://acousticbrainz.org/5690b243-ba46-4045-91c2-70297e37f1f7) at that pitch (0.93) |  |
| I Can't Stop Loving You | Ray Charles | F | [measured](https://acousticbrainz.org/94e24aee-330a-4f58-8774-794683684651) 0.2 under it (0.91) |  |
| I Fought the Law | The Bobby Fuller Four | G | [measured](https://acousticbrainz.org/bb92bad8-e0b7-45ae-907b-983a5c3e3189) at that pitch (0.88) |  |
| I Heard It Through the Grapevine | Marvin Gaye | Ebm | [measured](https://acousticbrainz.org/53c6740c-7a7d-4d07-a8d2-80cb828b3eb0) 0.5 over it (0.80); [Wikipedia](https://en.wikipedia.org/wiki/I_Heard_It_Through_the_Grapevine): E♭ minor | another copy lies 0.1 under Eb |
| I Only Have Eyes for You | The Flamingos | C | [measured](https://acousticbrainz.org/1b156eaa-47ee-4faa-8a64-3566ea847489) 0.2 under it (0.83) |  |
| I Still Haven't Found What I'm Looking For | U2 | Db | [measured](https://acousticbrainz.org/94793531-2679-4ea7-a273-945fdf64c06f) 0.1 over it (0.91); [Wikipedia](https://en.wikipedia.org/wiki/I_Still_Haven't_Found_What_I'm_Looking_For): D♭ major |  |
| I Walk the Line | Johnny Cash | Bb | [measured](https://acousticbrainz.org/a7fe4f29-d82d-4f75-a97a-e48093307187) 0.1 under it (0.91) |  |
| I Wanna Be Sedated | The Ramones | Gb | [measured](https://acousticbrainz.org/aef8c5f5-a79b-4b59-b27f-3cfd28556a55) at that pitch (0.88) |  |
| I Want to Hold Your Hand | The Beatles | G | [Wikipedia](https://en.wikipedia.org/wiki/I_Want_to_Hold_Your_Hand): G major |  |
| I Want You Back | The Jackson 5 | Ab | [Wikipedia](https://en.wikipedia.org/wiki/I_Want_You_Back): A♭ major |  |
| I'm So Lonesome I Could Cry | Hank Williams | E | [measured](https://acousticbrainz.org/c208a0e5-b2fb-45bd-8966-1dcc082df3d4) 0.2 under it (0.91) |  |
| I'm Waiting for the Man | The Velvet Underground | D | [measured](https://acousticbrainz.org/d8ab4548-4d2c-40a0-b236-341906cd3057) 0.1 over it (0.90) |  |
| Imagine | John Lennon | C | [measured](https://acousticbrainz.org/ec04e3c5-0548-4e73-bfc3-19a26108f302) at that pitch (0.97); [Wikipedia](https://en.wikipedia.org/wiki/Imagine_%28song%29): C major |  |
| In Bloom | Nirvana | Bb | [measured](https://acousticbrainz.org/e0b34092-01e8-40b9-90c4-80aba2a89bb2) at that pitch (0.85) |  |
| In My Life | The Beatles | A | [measured](https://acousticbrainz.org/5e7a3a47-3df6-4ae7-a60d-fb212758ad81) at that pitch (0.90) |  |
| In the Still of the Nite | The Five Satins | F | measured [here](https://acousticbrainz.org/c7202e5c-3e09-485e-ab4d-5cdc5c4c93af) and [here](https://acousticbrainz.org/9130a718-1d01-4ed1-b5b9-fd4717ac0769) 0.3 over it (0.93) | was Gb; 97 of 113 files are nearer to F, 10 lie halfway, 6 are nearer to Gb, as the faster copy was that the corpus was timed by |
| It's a Man's Man's Man's World | James Brown | Ebm | [measured](https://acousticbrainz.org/0dd84d71-d507-41a8-a404-15e21c830a8e) 0.2 over it (0.85); [Wikipedia](https://en.wikipedia.org/wiki/It's_a_Man's_Man's_Man's_World): E♭ minor |  |
| Jailhouse Rock | Elvis Presley | Eb | from memory: Eb |  |
| Johnny B. Goode | Chuck Berry | Bb | [measured](https://acousticbrainz.org/21cc39ba-11a1-4cb3-a00b-ab9048fa6cd3) at that pitch (0.81) |  |
| Jumpin' Jack Flash | The Rolling Stones | Bb | [measured](https://acousticbrainz.org/26f6d843-2c1f-4751-b6d5-f951b2fe2cd7) 0.5 over it (0.85) | between Bb and B |
| Kashmir | Led Zeppelin | D | [measured](https://acousticbrainz.org/9c08d02d-5e49-4ef9-b538-dce167adc54a) at that pitch (0.89) |  |
| Layla | Derek & the Dominos | C | [measured](https://acousticbrainz.org/2f791f8f-079f-4311-9a97-0416192954d4) 0.6 over it (0.81); [Wikipedia](https://en.wikipedia.org/wiki/Layla): D minor, verses C♯ minor, coda C major sped up a little | the coda, two thirds of a half step over C, is nearer to Db; the first part is not measured by itself |
| Let It Be | The Beatles | C | [measured](https://acousticbrainz.org/0cdc9b5b-b16b-4ff1-9f16-5b4ba76f1c17) at that pitch (0.89) |  |
| Let's Get It On | Marvin Gaye | Eb | [measured](https://acousticbrainz.org/52a922d8-e994-49d0-8e8f-ea9cd38d40e8) at that pitch (0.82) |  |
| Let's Stay Together | Al Green | F | [measured](https://acousticbrainz.org/b3384c19-483c-49ae-94d8-ec00ab56a25b) 0.3 under it (0.64) |  |
| Light My Fire | The Doors | G#m | [Wikipedia](https://en.wikipedia.org/wiki/Light_My_Fire): the LP ran slow, in A♭; the single in A | as the LP sounds; the single is in A minor |
| Like a Rolling Stone | Bob Dylan | C | [measured](https://acousticbrainz.org/26244520-0e1d-4d42-b101-ce6b83299d33) at that pitch (0.96) |  |
| Little Red Corvette | Prince | Db | [measured](https://acousticbrainz.org/18fe52d0-d030-4430-8b63-81b682baa5cc) at that pitch (0.91); [Wikipedia](https://en.wikipedia.org/wiki/Little_Red_Corvette): D♭ major |  |
| Living for the City | Stevie Wonder | Gb | [measured](https://acousticbrainz.org/1fa201b6-3d88-4de1-8c16-e600459b8dd4) 0.1 over it, another length (0.77) |  |
| London Calling | The Clash | Em | [measured](https://acousticbrainz.org/8f7f788e-131e-406e-8276-84a0a9f04fa0) 0.1 under it (0.86) |  |
| Long Tall Sally | Little Richard | F | [measured](https://acousticbrainz.org/5f5ca6c7-c398-4534-8928-6c8f1e35368d) 0.1 under it (0.85); [Wikipedia](https://en.wikipedia.org/wiki/Long_Tall_Sally): F |  |
| Lose Yourself | Eminem | Dm | [Wikipedia](https://en.wikipedia.org/wiki/Lose_Yourself): D minor |  |
| Loser | Beck | D | [Wikipedia](https://en.wikipedia.org/wiki/Loser_%28Beck_song%29): D major | the measurement is spoilt and says nothing |
| Losing My Religion | R.E.M. | Am | [measured](https://acousticbrainz.org/d4e0a590-e461-499a-8f62-b595b6c65ada) at that pitch (0.91) |  |
| Louie Louie | The Kingsmen | A | [measured](https://acousticbrainz.org/a52326ae-bb2e-43d6-a113-1817d6bf6ab5) at that pitch (0.85) |  |
| Love and Happiness | Al Green | G#m | [measured](https://acousticbrainz.org/eed211fe-122d-4c48-ace0-f85aab5d5ade) 0.2 under it (0.90) |  |
| Love Will Tear Us Apart | Joy Division | D | [measured](https://acousticbrainz.org/41746834-4a27-42f5-b651-61ef0ca59549) 0.1 under it (0.87) |  |
| Lust for Life | Iggy Pop | A | [measured](https://acousticbrainz.org/5af57212-2d77-4203-95a2-a6000b789c12) 0.1 over it, another length (0.82) |  |
| Maybellene | Chuck Berry | Bb | from memory: Bb |  |
| Me and Bobby McGee | Janis Joplin | A | [measured](https://acousticbrainz.org/a7bca451-b0c6-4757-9340-574d4961ff82) 0.1 over it (0.92) |  |
| The Message | Grandmaster Flash & the Furious Five | G#m | [measured](https://acousticbrainz.org/840315e1-7c2d-4d2a-866a-b580cfc63b62) 0.5 under it (0.68) | between G and G# |
| Mr. Tambourine Man | The Byrds | D | [measured](https://acousticbrainz.org/eb125944-a727-4df4-9ca5-2eefc501c78a) 0.1 under it (0.94); [Wikipedia](https://en.wikipedia.org/wiki/Mr._Tambourine_Man): D major |  |
| Mr. Tambourine Man | Bob Dylan | F | [measured](https://acousticbrainz.org/81ee2fd6-58a3-41de-b299-fe96dae9fde3) 0.1 under it (0.88) |  |
| My Generation | The Who | G | [measured](https://acousticbrainz.org/9ce06d95-8de5-4560-b280-9aa5387d100a) 0.3 over it (0.81); [Wikipedia](https://en.wikipedia.org/wiki/My_Generation): G, A, B♭, C |  |
| My Girl | The Temptations | C | [measured](https://acousticbrainz.org/a2e890c2-d341-403f-b875-719c0f24bb41) 0.2 over it (0.93) |  |
| Mystery Train | Elvis Presley | E | [measured](https://acousticbrainz.org/784b8459-c9e2-400d-9e3b-a11960ef7453) 0.3 under it (0.79) |  |
| No Woman, No Cry | Bob Marley & The Wailers | C | [measured](https://acousticbrainz.org/25b56e50-9952-4623-971b-27a754aac86e) at that pitch (0.88) |  |
| Norwegian Wood (This Bird Has Flown) | The Beatles | E | [measured](https://acousticbrainz.org/88bb6a78-48ae-48a2-be8d-c4f142ec04b2) at that pitch (0.85); [Wikipedia](https://en.wikipedia.org/wiki/Norwegian_Wood_%28This_Bird_Has_Flown%29): E major |  |
| Not Fade Away | Buddy Holly & the Crickets | E | [measured](https://acousticbrainz.org/82d05280-c5a5-40f5-b9b3-5922cba31e3d) 0.1 over it (0.87) |  |
| Nothing Compares 2 U | Sinead O'Connor | F | [measured](https://acousticbrainz.org/14c099d1-a8a4-4625-ac5c-7d245af4059f) at that pitch (0.93); [Wikipedia](https://en.wikipedia.org/wiki/Nothing_Compares_2_U): F major |  |
| Nuthin' But a 'G' Thang | Dr. Dre | Bm | nobody found but the corpus |  |
| One | U2 | C | [measured](https://acousticbrainz.org/44135d7f-f5d6-4ef9-8518-ed11f5b705e7) at that pitch (0.96); [Wikipedia](https://en.wikipedia.org/wiki/One_%28U2_song%29): half a step over A♭ minor |  |
| Paint It, Black | The Rolling Stones | Em | [measured](https://acousticbrainz.org/c6ddba3b-a1a4-40a5-b686-b040ba536f24) 0.6 over it (0.84) | copies differ: this one runs 2% faster than the one the corpus was timed by, which so lies 0.3 over E |
| Papa Was A Rollin' Stone | The Temptations | Bbm | [measured](https://acousticbrainz.org/c9a0b9d3-5bac-4792-a03e-6a1a0f001d5b) at that pitch, another length (0.88) |  |
| Papa's Got a Brand New Bag | James Brown | Em | [measured](https://acousticbrainz.org/4f12e4a3-d4f5-4831-90dc-2317975b5f20) at that pitch (0.74) |  |
| Paranoid Android | Radiohead | C | [measured](https://acousticbrainz.org/9f9cf187-d6f9-437f-9d98-d59cdbd52757) at that pitch (0.84); [Wikipedia](https://en.wikipedia.org/wiki/Paranoid_Android): G minor, A minor, C and D minor |  |
| People Get Ready | The Impressions | Db | [measured](https://acousticbrainz.org/9ea90384-9c29-40d8-a7cb-84eb1cb0fa08) at that pitch (0.76) |  |
| Please, Please, Please | James Brown | F | nobody found but the corpus |  |
| Proud Mary | Creedence Clearwater Revival | D | [measured](https://acousticbrainz.org/1632ee2b-4f4b-42eb-909f-8279e66dc1ce) 0.3 under it (0.89) |  |
| Purple Haze | The Jimi Hendrix Experience | Em | [measured](https://acousticbrainz.org/6146cf8f-f348-4370-8230-ed0e26d3a068) 0.1 under it (0.62) |  |
| Purple Rain | Prince | Bb | [measured](https://acousticbrainz.org/85a752f8-cbad-42e6-8828-bd81318e3c7d) at that pitch, another length (0.93) |  |
| Rave On | Buddy Holly & the Crickets | G | [measured](https://acousticbrainz.org/7a7ceb79-48f5-40c3-a834-36905e5543b4) 0.1 under it (0.93) |  |
| Redemption Song | Bob Marley & The Wailers | G | [measured](https://acousticbrainz.org/44f78249-8f06-42b4-adb7-31573a463e30) at that pitch (0.92); [Wikipedia](https://en.wikipedia.org/wiki/Redemption_Song): G major |  |
| Respect | Aretha Franklin | C | [measured](https://acousticbrainz.org/3847a919-2d14-43c7-ad4f-ef978725e432) at that pitch (0.88) |  |
| Ring of Fire | Johnny Cash | G | [measured](https://acousticbrainz.org/678faf1f-4789-4aa2-b84e-942b3dacff19) at that pitch (0.76) |  |
| River Deep - Mountain High | Ike & Tina Turner | G | nobody found but the corpus |  |
| Rock & Roll Music | Chuck Berry | Eb | [measured](https://acousticbrainz.org/f8349d65-48e4-4c6d-8a28-45700e78c9ec) at that pitch (0.74) |  |
| Rock Lobster | The B-52's | Cm | [Wikipedia](https://en.wikipedia.org/wiki/Rock_Lobster): C minor, chorus F minor |  |
| Rockin' in the Free World | Neil Young | Em | [measured](https://acousticbrainz.org/265a37e9-90d5-4587-9a9e-19e582671c04) at that pitch (0.61) |  |
| Roll Over Beethoven | Chuck Berry | Eb | [measured](https://acousticbrainz.org/ffe4a448-1b9f-4458-a8ce-7402f5a28130) 0.3 under it (0.66) |  |
| Satisfaction | The Rolling Stones | E | [measured](https://acousticbrainz.org/57888c47-f976-4417-9577-f45f118b58ca) 0.1 under it (0.82); [Wikipedia](https://en.wikipedia.org/wiki/%28I_Can't_Get_No%29_Satisfaction): E major |  |
| September Gurls | Big Star | E | [measured](https://acousticbrainz.org/a9844e7d-ec3b-45f9-a44d-281b042948f5) at that pitch (0.91) | the single's mix is 0.6 over E |
| Shake, Rattle and Roll | Big Joe Turner | Eb | [measured](https://acousticbrainz.org/68894c4e-b33d-4f63-a5a9-4f22562e2922) 0.1 under it (0.87) |  |
| She Loves You | The Beatles | G | from memory: G |  |
| Should I Stay or Should I Go | The Clash | D | [measured](https://acousticbrainz.org/266272ca-3a00-4364-b974-1aef7f1cc76d) at that pitch (0.83) |  |
| Shout (Parts 1 and 2) | The Isley Brothers | F | from memory: F |  |
| Smells Like Teen Spirit | Nirvana | Fm | [measured](https://acousticbrainz.org/5fb524f1-8cc8-4c04-a921-e34c0a911ea7) at that pitch (0.87); [Wikipedia](https://en.wikipedia.org/wiki/Smells_Like_Teen_Spirit): F minor |  |
| Stairway To Heaven | Led Zeppelin | Am | [measured](https://acousticbrainz.org/ccfdd180-22e1-49b9-bd81-b5fcf2c6474e) at that pitch (0.96) |  |
| Stand By Me | Ben E. King | A | [Wikipedia](https://en.wikipedia.org/wiki/Stand_by_Me_%28Ben_E._King_song%29): A |  |
| Strawberry Fields Forever | The Beatles | Bb | [Wikipedia](https://en.wikipedia.org/wiki/Strawberry_Fields_Forever): about B♭ major |  |
| Summer Babe | Pavement | D | [measured](https://acousticbrainz.org/ba858394-dc04-46e4-a4e8-8eae4d9ad65f) at that pitch (0.86) |  |
| Summertime Blues | Eddie Cochran | E | [measured](https://acousticbrainz.org/eab848d8-e8b4-47e9-9398-fcbf2bba9fc7) at that pitch (0.78) |  |
| Superstition | Stevie Wonder | Ebm | [measured](https://acousticbrainz.org/1d9a8f3b-e7b7-44b0-a004-04bc62f9755b) 0.1 under it (0.71) |  |
| Suspicious Minds | Elvis Presley | G | [measured](https://acousticbrainz.org/e97e462f-e473-40ff-8515-1addc4156388) at that pitch, another length (0.95) |  |
| Sweet Child O' Mine | Guns N' Roses | Db | [measured](https://acousticbrainz.org/1a8b5f7c-58ed-4757-a8d3-47bf7f77a32f) at that pitch (0.90) |  |
| Sympathy for the Devil | The Rolling Stones | E | [measured](https://acousticbrainz.org/5f4f78e0-148f-43e6-9e3a-f0af43312efe) 0.2 under it (0.63) |  |
| Take Me to the River | Al Green | Em | [measured](https://acousticbrainz.org/28f41205-4ed1-4ec6-bca2-8f77b36d726c) 0.1 over it (0.81) |  |
| Tangled Up in Blue | Bob Dylan | A | [measured](https://acousticbrainz.org/9e5680b3-1a52-4910-9a47-f04f46545b98) 0.1 over it (0.77) |  |
| Tears in Heaven | Eric Clapton | A | from memory: A |  |
| That'll Be the Day | Buddy Holly | A | [measured](https://acousticbrainz.org/091ecc6b-8bb2-4e09-b092-8e2fae028494) 0.1 under it (0.89) |  |
| That's All Right | Elvis Presley | A | from memory: A |  |
| Thunder Road | Bruce Springsteen | F | [measured](https://acousticbrainz.org/bbcedc0f-2fff-42f4-9ca6-6d2263d1a042) at that pitch (0.97) |  |
| The Times They Are A-Changin' | Bob Dylan | G | [measured](https://acousticbrainz.org/bb79ce9e-f3d5-4f84-b1a2-130f414f8034) at that pitch (0.85) |  |
| The Tracks of My Tears | The Miracles | G | [measured](https://acousticbrainz.org/c5f895e8-b796-4d79-bc88-959dadad4178) at that pitch (0.89) |  |
| Tutti Frutti | Little Richard | F | [measured](https://acousticbrainz.org/85a0bdf5-d31c-4ec2-9f22-70e6e32ffb48) at that pitch (0.92) |  |
| Up On the Roof | The Drifters | Ab | nobody found but the corpus |  |
| Voodoo Child (Slight Return) | Jimi Hendrix | Ebm | from memory: Ebm |  |
| Walk On By | Dionne Warwick | F | nobody found but the corpus |  |
| Waterloo Sunset | The Kinks | E | [measured](https://acousticbrainz.org/a431af7b-feaf-4f65-aafa-995960e7fcfe) 0.3 under it (0.92) |  |
| (We're Gonna) Rock Around the Clock | Bill Haley & His Comets | A | from memory: A |  |
| The Weight | The Band | A | from memory: A |  |
| What'd I Say | Ray Charles | E | [measured](https://acousticbrainz.org/c3c14a1b-ac67-4ab5-a305-f32f7fee6bc0) 0.1 under it (0.85) |  |
| What's Going On | Marvin Gaye | E | [measured](https://acousticbrainz.org/5a80bd9b-4d50-4329-a392-005e9b4be48f) at that pitch (0.91) |  |
| When a Man Loves a Woman | Percy Sledge | Db | from memory: Db |  |
| When Doves Cry | Prince & the Revolution | Am | [measured](https://acousticbrainz.org/180bced7-a6a3-472e-bcf2-51ae29b7959e) at that pitch (0.72) |  |
| While My Guitar Gently Weeps | The Beatles | Am | from memory: Am |  |
| A Whiter Shade of Pale | Procol Harum | C | [measured](https://acousticbrainz.org/57d17884-4645-43b4-bd55-f2b8717e12b5) at that pitch (0.94); [Wikipedia](https://en.wikipedia.org/wiki/A_Whiter_Shade_of_Pale): C major |  |
| Who Do You Love | Bo Diddley | Ab | [measured](https://acousticbrainz.org/158d31eb-89fa-49a1-9d30-ddc520e6041e) at that pitch (0.93) |  |
| Whole Lotta Love | Led Zeppelin | Em | [measured](https://acousticbrainz.org/9d9c8206-8b4c-45fc-8f12-ffc1940b2b7f) at that pitch (0.71); [Wikipedia](https://en.wikipedia.org/wiki/Whole_Lotta_Love): E |  |
| Whole Lotta Shakin' Goin On | Jerry Lee Lewis | C | [measured](https://acousticbrainz.org/c6247fa3-b825-460a-b6bd-490319a1b887) at that pitch (0.87) |  |
| Won't Get Fooled Again | The Who | A | [measured](https://acousticbrainz.org/2e42a0da-277e-4d69-a483-2db2f6a81869) at that pitch (0.92) |  |
| Yesterday | The Beatles | F | [measured](https://acousticbrainz.org/d671726d-4ef2-4567-9d92-acb7d89c3495) 0.1 under it (0.95); [Wikipedia](https://en.wikipedia.org/wiki/Yesterday_%28song%29): F major |  |
| You Can't Always Get What You Want | The Rolling Stones | C | [measured](https://acousticbrainz.org/9d8c543c-8dee-4aca-867e-909b496ca875) at that pitch (0.92); [Wikipedia](https://en.wikipedia.org/wiki/You_Can't_Always_Get_What_You_Want): C major |  |
| You Really Got Me | The Kinks | Ab | [measured](https://acousticbrainz.org/7491cee5-32f2-4d5e-82d1-9823418e38fb) 0.5 under it (0.81) | between G and Ab |
| You Send Me | Sam Cooke | G | [measured](https://acousticbrainz.org/8d6f9ba1-bb1f-4968-b9f8-f251e2a9b251) at that pitch (0.80) |  |
| You've Lost That Lovin' Feelin' | The Righteous Brothers | Db | [measured](https://acousticbrainz.org/60fe605c-7c44-4b98-82b1-41c0bfd9b96b) at that pitch (0.90) | the second author's version |
| Your Song | Elton John | Eb | [measured](https://acousticbrainz.org/b93ba25e-28f0-40b9-b0cd-e6c2e08336d8) at that pitch (0.95); [Wikipedia](https://en.wikipedia.org/wiki/Your_Song): E♭ major |  |
