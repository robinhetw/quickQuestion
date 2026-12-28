# Open Trivia DB 題目來源（v12 新增） / Sources for OpenTDB questions added in v12

v12 新增的題目改作自 [Open Trivia Database](https://opentdb.com)（OpenTDB），採 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 授權。改作的內容包括挑選、翻成繁體中文、改寫英文題目，以及修正錯誤選項，改作後的題目採相同授權。原始資料是 2026-12-28 從 OpenTDB API 抓取的（`type=multiple`，使用 session token 避免重複）。

每一題的正解都查證過。只標注有改動或需要說明的題目，其餘題目只修了文字或拼字，原意沒變。

| 分類 | 新增 id | 題數 |
|---|---|---|
| general（一般常識） | general-301 – general-330 | 30 |
| science（科學） | science-301 – science-330 | 30 |
| geography（地理） | geography-301 – geography-330 | 30 |
| history（歷史） | history-301 – history-330 | 30 |
| animals（動物） | animals-301 – animals-325 | 25 |

動物分類少 5 題：OpenTDB 的 Animals 類只有約 60 題選擇題，扣掉題庫已有的、重複的和不適合的題目後不夠 30 題，所以另外從 Science & Nature 選了 5 題和動物有關的題目，還是只湊到 25 題。


## general

| id | OpenTDB 分類 | OpenTDB 原題（英文） | 說明 |
|---|---|---|---|
| general-301 | General Knowledge (9) | Which sign of the zodiac comes between Virgo and Scorpio? → Libra |  |
| general-302 | General Knowledge (9) | Gouda cheese is from which European country? → The Netherlands |  |
| general-303 | General Knowledge (9) | What fruit is a traditional ingredient of a Black Forest Gateau? → Cherries |  |
| general-304 | General Knowledge (9) | Which famed architect, who died in 2019 aged 102, designed the glass pyramid at the Louvre museum in Paris? → I. M. Pei |  |
| general-305 | General Knowledge (9) | What is the perimeter of a circle more commonly known as? → Circumference | 中文題目移除「（周長）」以免洩漏答案。 |
| general-306 | General Knowledge (9) | Which product did Nokia, the telecommunications company, originally sell? → Paper |  |
| general-307 | General Knowledge (9) | What was the original name of the search engine "Google"? → BackRub |  |
| general-308 | General Knowledge (9) | Located in Chile, El Teniente is the world's largest underground mine for what metal? → Copper |  |
| general-309 | General Knowledge (9) | In a standard set of playing cards, which is the only king without a moustache? → Hearts |  |
| general-310 | General Knowledge (9) | What is the name given to Indian food cooked over charcoal in a clay oven? → Tandoori | 修正錯字 Tiki masala → Tikka masala。 中文題目移除「（tandoor）」以免洩漏答案；選項 Tikka masala 換成 Samosa（咖哩角）。 |
| general-311 | General Knowledge (9) | What is the name of the poker hand containing three of a kind and a pair? → Full House |  |
| general-312 | General Knowledge (9) | What alcoholic drink is mainly made from juniper berries? → Gin |  |
| general-313 | General Knowledge (9) | Which one of these Swedish companies was founded in 1943? → IKEA |  |
| general-314 | General Knowledge (9) | What is the highest number of Michelin stars a restaurant can receive? → Three |  |
| general-315 | General Knowledge (9) | What does the Latin phrase "Veni, vidi, vici" translate into English? → I came, I saw, I conquered |  |
| general-316 | General Knowledge (9) | The word "dozen" usually refers to a group of how many objects? → 12 |  |
| general-317 | General Knowledge (9) | Foie gras is a French delicacy typically made from what part of a duck or goose? → Liver |  |
| general-318 | General Knowledge (9) | What is the last letter of the Greek alphabet? → Omega |  |
| general-319 | General Knowledge (9) | What Latin phrase roughly translates to "seize the day"? → Carpe diem |  |
| general-320 | General Knowledge (9) | The tale of Robin Hood originates from which country? → England |  |
| general-321 | General Knowledge (9) | How many notes are there on a standard grand piano? → 88 |  |
| general-322 | General Knowledge (9) | Which of these Indian languages is not part of the Indo-European language family? → Tamil |  |
| general-323 | General Knowledge (9) | What is the name of NASA’s most famous space telescope? → Hubble Space Telescope | 原題問「NASA 最有名的太空望遠鏡」，選項是玩笑（Big Eye、Death Star）。改成問 1990 年發射、以天文學家命名的望遠鏡，選項換成韋伯、克卜勒、史匹哲。 |
| general-324 | General Knowledge (9) | Which country drives on the left side of the road? → Japan |  |
| general-325 | General Knowledge (9) | What is the first book of the Old Testament? → Genesis |  |
| general-326 | General Knowledge (9) | What nuts are used in the production of marzipan? → Almonds |  |
| general-327 | General Knowledge (9) | The Fields Medal, one of the most sought after awards in mathematics, is awarded every how many years? → 4 |  |
| general-328 | General Knowledge (9) | Earl Grey tea is black tea flavoured with what? → Bergamot oil |  |
| general-329 | General Knowledge (9) | The Flag of the European Union has how many stars on it? → 12 |  |
| general-330 | General Knowledge (9) | On a dartboard, what number is directly opposite No. 1? → 19 | 已核對標準飛鏢靶的數字順序（20, 1, 18 … 12, 5），1 的對面是 19。 |

## science

| id | OpenTDB 分類 | OpenTDB 原題（英文） | 說明 |
|---|---|---|---|
| science-301 | Science & Nature (17) | What is the unit of electrical resistance? → Ohm |  |
| science-302 | Science & Nature (17) | Which major extinction event was caused by an asteroid collision and eliminated the majority of non-avian dinosaurs? → Cretaceous-Paleogene |  |
| science-303 | Science & Nature (17) | What is the elemental symbol for mercury? → Hg |  |
| science-304 | Science & Nature (17) | Which noble gas has the lowest atomic number? → Helium |  |
| science-305 | Science & Nature (17) | What is the chemical formula for ammonia? → NH3 |  |
| science-306 | Science & Nature (17) | The humerus, paired radius, and ulna come together to form what joint? → Elbow |  |
| science-307 | Science & Nature (17) | Approximately what percentage of Earth's atmosphere is Oxygen? → 21% |  |
| science-308 | Science & Nature (17) | What was the name of the first artificial Earth satellite, launched by the Soviet Union in 1957? → Sputnik 1 |  |
| science-309 | Science & Nature (17) | Which type of rock is created by intense heat AND pressure? → Metamorphic | 干擾選項 Diamond（鑽石）換成 Granite（花崗岩），鑽石不是岩石類別但易混淆。 |
| science-310 | Science & Nature (17) | Autosomal-dominant Compelling Helio-Ophthalmic Outburst syndrome is the need to do what when seeing the Sun? → Sneeze |  |
| science-311 | Science & Nature (17) | How many types of quarks are there in the standard model of physics? → 6 |  |
| science-312 | Science & Nature (17) | The Sun consists of mostly which two elements? → Hydrogen & Helium |  |
| science-313 | Science & Nature (17) | Who developed the first successful polio vaccine in the 1950s? → Jonas Salk |  |
| science-314 | Science & Nature (17) | Approximately how long is a year on Uranus? → 84 Earth years |  |
| science-315 | Science & Nature (17) | To the nearest minute, how long does it take for light to travel from the Sun to the Earth? → 8 Minutes |  |
| science-316 | Science & Nature (17) | How many laws of thermodynamics are there? → Four | 答案 4 條是把第零定律算在內，題目已註明。 |
| science-317 | Science & Nature (17) | Which moon is the only satellite in our solar system to possess a dense atmosphere? → Titan |  |
| science-318 | Science & Nature (17) | What produces the green colour of most plant leaves? → Chlorophyll | 原選項「Natural pigments」本身也對（葉綠素就是天然色素），換成胡蘿蔔素。 |
| science-319 | Science & Nature (17) | Which planet did the "Viking 1" spacecraft send surface images of, starting in 1976? → Mars |  |
| science-320 | Science & Nature (17) | What did Gregory Mendel use to test genetic crossovers? → Peas | 原選項「Flowers」和豌豆重疊（豌豆也開花），換成果蠅。 |
| science-321 | Science & Nature (17) | All the following metal elements are liquids at or near room temperature EXCEPT: → Beryllium |  |
| science-322 | Science & Nature (17) | Gannymede is the largest moon of which planet? → Jupiter |  |
| science-323 | Science & Nature (17) | What causes Lyme disease? → A bacteria | 選項「寄生蟲」改為「寄生蠕蟲」，與英文 A parasitic worm 一致。 |
| science-324 | Science & Nature (17) | What is the lowest layer of the Earth's atmosphere named? → Troposphere |  |
| science-325 | Science & Nature (17) | Deuterium is an isotope of which element? → Hydrogen |  |
| science-326 | Science & Nature (17) | Botanically speaking, which of these fruits is NOT a berry? → Strawberry |  |
| science-327 | Science & Nature (17) | A comet's gaseous envelope (which creates the tail) is called what? → The coma | 原選項 backwash、ablative 不通，換成彗核、電離層。 |
| science-328 | Science & Nature (17) | Which of these is used to show that Earth spins on an axis? → Foucault Pendulum |  |
| science-329 | Science & Nature (17) | A positron is an antiparticle of a what? → Electron |  |
| science-330 | Science & Nature (17) | What is the largest living organism currently known to man? → Honey Fungus | 原題「已知最大的生物」有爭議（以質量算可能是 Pando 顫楊群落），題目限定「以面積計」，答案是奧氏蜜環菌（Armillaria ostoyae）。 題目改為「下列哪一種生物，單一個體的占地面積最大？」，避免「最大生物」的爭議。 |

## geography

| id | OpenTDB 分類 | OpenTDB 原題（英文） | 說明 |
|---|---|---|---|
| geography-301 | Geography (22) | In which ocean is the Réunion island? → Indian Ocean |  |
| geography-302 | Geography (22) | Which one of these archipelagos are NOT a part of the United Kingdom? → The Channel Islands |  |
| geography-303 | Geography (22) | What is the only country in the world with a flag that doesn't have four right angles? → Nepal |  |
| geography-304 | Geography (22) | The Svalbard Archipelago is a dependency of which country? → Norway |  |
| geography-305 | Geography (22) | Kuala Lumpur is the capital of which country? → Malaysia |  |
| geography-306 | Geography (22) | Which European city is known as the "City of Light"? → Paris |  |
| geography-307 | Geography (22) | Which of these African countries displays a gun on their flag? → Mozambique |  |
| geography-308 | Geography (22) | What is the name of the former country that was succeeded by countries such as Serbia, Croatia and Slovenia? → Yugoslavia |  |
| geography-309 | Geography (22) | How many stars are featured on New Zealand's flag? → 4 |  |
| geography-310 | Geography (22) | What is the tallest mountain in Canada? → Mount Logan |  |
| geography-311 | Geography (22) | Which of these is NOT an island that is part of the Philippines? → Java |  |
| geography-312 | Geography (22) | Greenland is a part of which kingdom? → Denmark |  |
| geography-313 | Geography (22) | What is the Finnish word for "Finland"? → Suomi |  |
| geography-314 | Geography (22) | What is the Polish city known to Germans as Danzig? → Gdańsk |  |
| geography-315 | Geography (22) | The formerly East-Prussian city of Königsberg is known as which Russian City today? → Kaliningrad |  |
| geography-316 | Geography (22) | Into which basin does the Jordan River flow into? → Dead Sea |  |
| geography-317 | Geography (22) | The Andaman and Nicobar Islands in South East Asia are controlled by which country? → India |  |
| geography-318 | Geography (22) | How many independent countries are there within the continent of South America? → 12 |  |
| geography-319 | Geography (22) | A lion brandishing a sword is depicted on the national flag of which country? → Sri Lanka |  |
| geography-320 | Geography (22) | Lake Titicaca is located between which two nations? → Peru and Bolivia |  |
| geography-321 | Geography (22) | Which city is the capital of Switzerland? → Bern | 原錯誤選項 Frankfurt、Wien 不在瑞士，換成日內瓦、巴塞爾，比較有鑑別度。 |
| geography-322 | Geography (22) | Which country has three capital cities? → South Africa |  |
| geography-323 | Geography (22) | Which country is the Taedong River in? → North Korea |  |
| geography-324 | Geography (22) | What is the name of the only remaining Grand Duchy in the world ? → Luxembourg |  |
| geography-325 | Geography (22) | Where is the world's oldest still operational space launch facility located? → Kazakhstan |  |
| geography-326 | Geography (22) | Which country is completely landlocked by South Africa? → Lesotho | 原選項「Swaziland」已在 2018 年改名，用史瓦帝尼（Eswatini）。 |
| geography-327 | Geography (22) | Which of these countries is "doubly landlocked" (surrounded entirely by one or more landlocked countries)? → Uzbekistan |  |
| geography-328 | Geography (22) | Ouagadougou is the capital of which African country? → Burkina Faso |  |
| geography-329 | Geography (22) | Which is the largest freshwater lake in the world? → Lake Superior | 題目加上「以面積計」，因為最大的湖裏海是鹹水湖。 |
| geography-330 | Geography (22) | With which country does France share its largest land border → Brazil | 查證：法巴邊界（經法屬圭亞那）約 730 公里，法西邊界約 623 公里。 題目補上「把海外領土也算進去」，因為巴西邊界是經法屬圭亞那。 |

## history

| id | OpenTDB 分類 | OpenTDB 原題（英文） | 說明 |
|---|---|---|---|
| history-301 | History (23) | All of the following are names of the Seven Warring States EXCEPT: → Zhai (翟) |  |
| history-302 | History (23) | These two countries held a commonwealth from the 16th to 18th century. → Poland and Lithuania | 原錯誤選項（Hutu and Rwanda、North Korea and South Korea 等）是玩笑，換成奧地利與匈牙利、瑞典與挪威、捷克與斯洛伐克，這幾組的聯合都不在 16–18 世紀。 |
| history-303 | History (23) | The catastrophic nuclear accident that occurred in Ukraine in 1986 occurred at which power plant? → Chernobyl |  |
| history-304 | History (23) | The ancient city of Chichén Itzá was built by which civilization? → Mayans |  |
| history-305 | History (23) | Which Roman Emperor led the Roman Empire to reach its maximum territorial extent? → Trajan |  |
| history-306 | History (23) | What is widely considered to be the oldest civilization known to mankind? → Sumeria |  |
| history-307 | History (23) | The 15th century conflicts between the Houses of York and Lancaster are known as the Wars of the what? → Wars of the Roses | 原選項不完整（Lillies），已修正拼字。 |
| history-308 | History (23) | When did Vesuvius destroy the city of Pompeii? → 79 AD |  |
| history-309 | History (23) | How many years did the Hundred Years' War last? → 116 |  |
| history-310 | History (23) | Against which country did the Dutch Republic fight the Eighty Years' War? → Spain |  |
| history-311 | History (23) | When is the Ides of March? → March 15 |  |
| history-312 | History (23) | In what year did the First World War end? → 1918 |  |
| history-313 | History (23) | Who is attributed credit for recording the epic poem The Odyssey? → Homer |  |
| history-314 | History (23) | Which of these countries was NOT a part of the Soviet Union? → Afghanistan |  |
| history-315 | History (23) | What was the unofficial name for Germany between 1919 and 1933? → Weimar Republic | 原選項「Oesterreich」是奧地利不是德國，換成德意志帝國。 |
| history-316 | History (23) | When did construction of the Suez Canal finish? → 1869 |  |
| history-317 | History (23) | During the Mongolian invasions of Japan, what were the Mongol boats mostly stopped by? → Typhoons | 原題「蒙古艦隊主要是被什麼擋下」有爭議（武士的抵抗也很重要），改成問 1281 年第二次東征艦隊遇到什麼天災：颱風，這點有定論。 |
| history-318 | History (23) | What battle was the longest in World War I, lasting approximately 303 days? → Battle of Verdun | 原選項 Stalingrad 是二戰戰役，換成一戰的坦能堡戰役。凡爾登戰役約 303 天（1916-02-21 至 12-18）。 |
| history-319 | History (23) | Which country had an "Orange Revolution" between 2004 and 2005? → Ukraine |  |
| history-320 | History (23) | When did Norway become free from Sweden? → 1905 |  |
| history-321 | History (23) | Which famous world leader is famed for the saying, "Let them eat cake", yet is rumored that he/she never said it at all? → Marie Antoinette |  |
| history-322 | History (23) | In World War I, what was the name of the alliance of Germany, Austria-Hungary, the Ottoman Empire, and Bulgaria? → The Central Powers | 原選項「Authoritarian Alliance」是虛構的，換成協約國。 |
| history-323 | History (23) | Where was Portuguese explorer Ferdinand Magellan killed in 1521? → The Phillipines |  |
| history-324 | History (23) | Which of these countries remained neutral during World War II? → Switzerland |  |
| history-325 | History (23) | After his loss at the Battle of Waterloo, Napoleon Bonaparte was exiled to which island? → St. Helena |  |
| history-326 | History (23) | Who was Hannibal? → Carthaginian general | 原選項「British serial killer」指虛構人物漢尼拔．萊克特，換成羅馬皇帝。 |
| history-327 | History (23) | Who led France during the "Reign of Terror" ? → Maximilien Robespierre |  |
| history-328 | History (23) | Who assassinated Archduke Franz Ferdinand? → Gavrilo Princip |  |
| history-329 | History (23) | Who crowned Charlemagne as Holy Roman Emperor on Christmas Day in 800? → Pope Leo III |  |
| history-330 | History (23) | In what year did William the Conqueror take control of England? → 1066 |  |

## animals

| id | OpenTDB 分類 | OpenTDB 原題（英文） | 說明 |
|---|---|---|---|
| animals-301 | Animals (27) | Which species of Brown Bear is not extinct? → Syrian Brown Bear |  |
| animals-302 | Animals (27) | Which of these animals are not real? → Nemean Lion | Sea Dragon 譯為葉海龍，是真實存在的海龍科魚類。 |
| animals-303 | Animals (27) | Which dog breed is named after a region in Croatia → Dalmatian |  |
| animals-304 | Animals (27) | To which biological phylum do all mammals, birds and reptiles belong? → Chordata |  |
| animals-305 | Animals (27) | About how much of their body weight in food do sea otters eat every day? → 25% |  |
| animals-306 | Animals (27) | Which of these is a colony of polyps and not a jellyfish? → Portuguese Man-of-War | Sea wasp（箱水母）、Irukandji 都是真正的水母（箱水母綱）。僧帽水母是管水母，由許多個體組成群體。 |
| animals-307 | Animals (27) | Which of the following is NOT a venomous snake? → Reticulated python |  |
| animals-308 | Animals (27) | "Decapods" are an order of ten-footed crustaceans.  Which of these are NOT decapods? → Krill |  |
| animals-309 | Animals (27) | What colour is the female blackbird? → Brown |  |
| animals-310 | Animals (27) | How many known living species of hyenas are there? → 4 | 題目移除「（包括土狼）」的括號說明。 |
| animals-311 | Animals (27) | What is the fastest animal? → Peregrine Falcon |  |
| animals-312 | Animals (27) | The Kākāpō is a large, flightless, nocturnal parrot native to which country? → New Zealand |  |
| animals-313 | Animals (27) | What is the name for a male bee that comes from an unfertilized egg? → Drone | 原題「雄蜂叫什麼」在中文會直接洩漏答案，改成問哪一種蜜蜂由未受精卵發育而成。原選項「Male」換成蜂后。 |
| animals-314 | Animals (27) | Which is the national animal of India? → Tiger |  |
| animals-315 | Animals (27) | Unlike on most salamanders, this part of a newt is flat? → Tail | 中文的 salamander 和 newt 都叫蠑螈，題目改用「有尾目兩棲類（例如山椒魚）」來說明。 |
| animals-316 | Animals (27) | What does "hippopotamus" mean and in what langauge? → River Horse (Greek) | 改問 hippopotamus 源自哪一種語言；選項改為希臘文、拉丁文、阿拉伯文、古埃及文。 |
| animals-317 | Animals (27) | Snakes and lizards are known to flick their tongue, this behavior is to? → Capture scent particles |  |
| animals-318 | Animals (27) | Hippocampus is the Latin name for which marine creature? → Seahorse |  |
| animals-319 | Animals (27) | What is the scientific name of the Common Chimpanzee? → Pan troglodytes |  |
| animals-320 | Animals (27) | What was the name of the Ethiopian Wolf before they knew it was related to wolves? → Simien Jackel | 也曾被稱為 Simien fox，選項裡沒有這個名稱。 |
| animals-321 | Science & Nature (17) | Which of these animals belongs in class Chondrichthyes? → Great white shark |  |
| animals-322 | Science & Nature (17) | Where did the dog breed "Chihuahua" originate? → Mexico |  |
| animals-323 | Science & Nature (17) | When was the first mammal successfully cloned? → 1996 | 原題「第一隻成功複製的哺乳動物」不正確（1984 年已用胚胎細胞複製出綿羊），改成「第一隻用成體細胞複製的哺乳動物」桃莉羊（1996 年 7 月 5 日出生）。 |
| animals-324 | Science & Nature (17) | How many legs is it biologically impossible for a centipede to have? → 100 | 蜈蚣的步足永遠是奇數對，所以 100 隻（50 對）不可能。50、74 隻分別是 25、37 對（奇數對，可能）。選項 26 隻改成 30 隻（15 對，同樣是奇數對）。 |
| animals-325 | Science & Nature (17) | What was the first living creature in space? → Fruit Flies | 美國用 V-2 火箭把果蠅送上太空（1947-02-20 成功回收；1946-07 可能已有一次，但沒有回收）。題目拿掉了原本的年份，以免爭議。 |
