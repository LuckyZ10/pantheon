# Pantheon 0.1.0 acceptance checklist

[简体中文（权威）](first-release.md) | **English**

This is the proposed acceptance checklist for Pantheon's first public installable release. Exercise the core actions on Pantheon's own blueprint, then have a first-time user incubate a team of their own starting from one sentence. For progress so far, see the [project status](status.en.md).

## Installation and first use

1. Start with the public instructions. In a supported version of DeepSeek Harness, follow the instructions to add the Pantheon plugin index, select `0.1.0` in Discover, and confirm the installation. Then follow the instructions to install the same version from a local directory. Both routes must open the plugin successfully. The version number, supported DeepSeek Harness versions, and changelog must agree. [Changelog](../CHANGELOG.en.md)
2. On first launch, someone starting a new project sees “What project would you like to start?” They describe their idea in one sentence, answer follow-up questions, and confirm the summary. A teammate handles incubation using the instructions, and the new captain and teammates appear on a new blueprint. The user can tell who handles what and where work goes next, then have the new team do a small task and see the result.

## Walk through Pantheon's own blueprint

The numbers follow the Pantheon team's `validate-pantheon` walkthrough. Section 0 is a prerequisite. Perform steps 1–10 in the working plugin. Step 11 (lessons flowing back to the Mother) and step 12 (blueprints picking up changes from the Mother) are for later verification. Exercise steps 5–7 together, then use a different task for step 8. [Runtime design](architecture/negotiation-runtime.en.md)

| Step | Action | What counts as passing |
|---|---|---|
| 0 | Move in all seven teammates | Hermes and six teammates start new conversations from their own profiles. Names, duties, instructions, colors, and working directories match. The team can read its rules and shared material. Old conversations stay where they are. |
| 1 | Open the Pantheon blueprint | Open the plugin from DeepSeek Harness and find Pantheon in the collection. The blueprint shows the team that just moved in. |
| 2 | See the team and its status | The blueprint shows seven teammates, the captain's box, and three inherited circles. Give a teammate work and see the card and overall status change as it actually works. |
| 3 | Talk to a teammate | Select Daedalus and send a message. See his reply to that message. Reopen the conversation and find both the original and the reply, each shown once. |
| 4 | Leave a note on a teammate | Leave Iris a specific change to make. She receives the note, makes the change, and reports what she changed. The note on the blueprint goes from waiting to done. The verifier can see the actual change. |
| 5 | Have the captain assign work and two teammates start talking it out | Hermes assigns a task to two teammates. They receive it and start talking it out. The user can find it on the blueprint, and Hermes can check how far they have got. |
| 6 | Watch them talk it out | Open the discussion and see who said what, the current round, and the round limit. A round is one reply from each side, and the platform counts the rounds. |
| 7 | Reach five rounds without agreement and let the captain decide | At five rounds, the platform stops relaying replies and gives both proposals to Hermes. Hermes decides within his remit. The decision appears on the line, and the user can see and undo the change. |
| 8 | Have the captain ask the user to choose | Use a different task that needs the user's judgment. Hermes gets both proposals, then sends the user a question and options. After the user chooses, the blueprint shows the decision and the team continues accordingly. |
| 9 | Disconnect a line for now, then reconnect it | While the line is disconnected, handoffs on that line wait at the sending end and both teammates stay in place. Reconnecting delivers each waiting item to the receiving end once. |
| 10 | Add a teammate | The captain proposes adding a teammate. After the user approves, the new teammate appears on the blueprint with a name, duties, and boundaries. The user can open a conversation with them. |

## What counts as a real run

- **Use the same release candidate throughout.** Use the DeepSeek Harness desktop app with an AI model the verifier configured. Perform the actions above from the plugin interface. Teammate status and replies must update without reloading the page. For the discussion test, use a task that can reliably reach five rounds without agreement and check who said what in each round. Previews, simulated backends, test models, isolated tests, and design walkthroughs can help diagnose problems. The full path still needs a real run.
- **Repeat from clean settings.** Complete at least two clean installations. In at least one run, someone who has never written code and is new to the plugin follows the public instructions independently. They can explain what to click next and understand any error messages. A run that needs a developer to click for them, edit files, or connect pieces by hand fails.
- **Check changes and reopen.** Undo the change to the line from step 7. Reopen the plugin and check the blueprint, notes, conversations, and the final state of the line. If an action is unavailable, the interface must say so. What the user sees must match what happened.
- **Keep evidence for every step.** Record the DeepSeek Harness and plugin versions. Capture a screenshot or recording and a short result for every step, then submit the record under `docs/validate/`. Mark any failed step or missing evidence in the checklist and test it again. [Example verification record](validate/experiments-report.en.md)

Once the checklist passes, the repository owner decides whether to release `0.1.0`.
