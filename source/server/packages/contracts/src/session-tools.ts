// Generated from contracts/session-tools by `gmake generate-contracts`. Do not edit.

/**
 * Puts one question, plan or mock to the maintainer, with the progress so far. Send the one object that kind names and neither of the other two.
 */
export interface Ask {
/**
 * The run id you were given.
 */
run: string
/**
 * What you are asking about. Send the object with the same name.
 */
kind: ("question" | "plan" | "mock")
/**
 * Where the session is. The maintainer reads it beside what you ask.
 */
progress: {
/**
 * The step you are at, in one short sentence in your own words.
 */
step: string
/**
 * Every decision settled so far, oldest first. Send the whole list each time. Empty when nothing is settled.
 */
settled: {
/**
 * What had to be decided.
 */
question: string
/**
 * What was decided.
 */
answer: string
}[]
/**
 * About how many decisions are left. An estimate.
 */
left: number
}
/**
 * One question with its options. Send it when kind is question.
 */
question?: {
/**
 * The question itself.
 */
text: string
/**
 * What the maintainer needs to know to answer, in Markdown. Leave it out when there is nothing to add.
 */
background?: string
/**
 * Two to four answers to choose from. The maintainer can also answer in their own words.
 * 
 * @minItems 2
 * @maxItems 4
 */
options: [{
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}, {
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}]|[{
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}, {
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}, {
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}]|[{
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}, {
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}, {
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}, {
/**
 * The answer in a few words.
 */
label: string
/**
 * What choosing it means.
 */
description: string
}]
/**
 * The position in options of the one you recommend, counted from 0.
 */
recommended: number
}
/**
 * A plan to approve or send back with notes. Send it when kind is plan.
 */
plan?: {
/**
 * What the plan is for, in one line.
 */
title: string
/**
 * Everything you will write to GitHub, as one Markdown text.
 */
body: string
}
/**
 * A picture of a screen to approve or send back with notes. Send it when kind is mock.
 */
mock?: {
/**
 * What the picture shows, in one line.
 */
title: string
/**
 * What you want to say about it. Leave it out when there is nothing to add.
 */
note?: string
/**
 * The path of the .svg file on this machine.
 */
file: string
}
}

/**
 * Ends the session with its report.
 */
export interface Finish {
/**
 * The run id you were given.
 */
run: string
/**
 * The report, in Markdown, with links to what you wrote. When something was refused, say what was refused and what is left undone.
 */
summary: string
}
