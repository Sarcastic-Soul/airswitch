// Word list for prediction, roughly most common first. Everyday spoken English plus
// words people at home or in care often need. Lowercase, no duplicates.
const LIST = `
i you the to a it is and that what can me my we be do have not this no yes of in
for on with your are was will he she they at get go just like want need know so
please thank thanks help now here there one up out about come some could would time
water tea coffee drink food eat hungry thirsty light lights window door open close
cold warm hot too tired sleep rest bed chair sit stand move turn pillow blanket
toilet bathroom wash shower medicine phone call someone mum mom dad home family friend
nurse carer doctor tv music radio book read watch listen quiet loud louder softer
good bad fine okay ok well better worse happy sad sorry love wait stop again more less
today tomorrow tonight morning afternoon evening later soon how why when where who which
yes sure maybe really very much little bit all something nothing anything everything
uncomfortable comfortable pain hurts sore itch itchy glasses hand head back leg arm feet foot
left right down off on fan heater curtain curtains outside walk visit visitors
please don't can't won't i'm it's that's what's let's
look see hear feel think tell talk say ask give take put bring make keep leave
`;

export const WORDS = Object.freeze([...new Set(LIST.split(/\s+/).filter(Boolean))]);
