// Entirely made-up households, phones and drivers. Map points are public parks,
// used as stand-ins so no private home is ever plotted or sent to a map service.
export const pickup={name:'Greynolds Park, North Miami Beach, FL',label:'Practice pickup',lat:25.93795,lng:-80.15103};
export const finishes={
 'Community center':{name:'Aventura Community Recreation Center, Aventura, FL',lat:25.95007,lng:-80.13556},
 'Park':{name:'Greynolds Park, North Miami Beach, FL',lat:25.93795,lng:-80.15103}
};
// [family, driver, boxes, public park, lat, lng, drop-off note]
const rows=[
 ['Plum','dina',1,'Oleta River State Park, North Miami Beach, FL',25.91343,-80.12987,'Leave at the front door.'],
 ['Cedar','dina',2,'Haulover Park, Miami, FL',25.91144,-80.12348,'Ring once, then wait a minute.'],
 ['Juniper','dina',3,'Samson Oceanfront Park, Sunny Isles Beach, FL',25.93754,-80.12079,'Check in at the lobby desk.'],
 ['Willow','dina',1,'Gwen Margolis Park, Sunny Isles Beach, FL',25.94031,-80.12524,'Side entrance by the garden.'],
 ['Birch','dina',2,'Heritage Park, Sunny Isles Beach, FL',25.95508,-80.12103,'Text before arriving.'],
 ['Clover','eli',3,'Founders Park, Aventura, FL',25.95268,-80.13762,'Leave with the doorman.'],
 ['Lantern','eli',1,'Waterways Park, Aventura, FL',25.97371,-80.13591,'Second floor, stairs on the left.'],
 ['Marigold','eli',2,'Peter Bluesten Park, Hallandale Beach, FL',25.97923,-80.14575,'Please knock softly.'],
 ['Alder','eli',2,'Golden Isles Tennis Center, Hallandale Beach, FL',25.98273,-80.13365,'Gate code given by dispatch.'],
 ['Maple','eli',1,'North City Beach Park, Hallandale Beach, FL',25.98643,-80.11812,'Use the marked practice entrance.'],
 ['Elm','ari',2,'Ojus Park, Miami, FL',25.95120,-80.14810,'Back porch, cooler is out.'],
 ['Fern','ari',1,'Ives Estates Park, Miami, FL',25.97058,-80.16937,'Leave at the front door.'],
 ['Hazel','ari',3,'Allen Park, North Miami Beach, FL',25.92438,-80.16501,'Buzz unit 2.'],
 ['Laurel','ari',2,'Enchanted Forest Elaine Gordon Park, North Miami, FL',25.90136,-80.16364,'Dog in the yard, use the front.'],
 ['Aspen','ari',1,'Snake Creek Canal Park, North Miami Beach, FL',25.92842,-80.13675,'Ring once.'],
 ['Poppy',null,2,'Veterans Park, Aventura, FL',25.94591,-80.13821,'Deliver to the side door.'],
 ['Sage',null,1,'Aventura Arts and Cultural Center, Aventura, FL',25.94997,-80.13459,'Call from the parking lot.'],
 ['Olive',null,3,'Joseph Scavo Park, Hallandale Beach, FL',25.99540,-80.12632,'Leave with a neighbor if away.']
];
export const households=rows.map(([family,driverKey,boxes,place,lat,lng,instructions],i)=>({
 label:family,name:`${family} family (sample)`,driverKey,boxes,place,lat,lng,instructions,position:i+1,
 address:`${101+i*2} Fictional ${family} Way, Sample City, FL 33000`,
 phone:`305-555-01${String(i+10)}`,email:`${family.toLowerCase()}@example.test`
}));
export const driverProfiles={
 dina:{name:'Dina',phone:'305-555-0150',vehicle:'Sample minivan',capacity:9},
 eli:{name:'Eli',phone:'305-555-0151',vehicle:'Sample sedan',capacity:9},
 ari:{name:'Ari',phone:'305-555-0152',vehicle:'Sample SUV',capacity:9}
};
