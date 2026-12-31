import type { MessageCatalog } from '../types.ts';

export const en = {
  'app.documentTitle': 'AI Hub · Simulated demo',
  'app.skipToContent': 'Skip to main content',
  'app.loading': 'Loading workspace…',

  'nav.header': 'Main bar',
  'nav.newTask': 'New task',
  'nav.ask': 'Ask AI',
  'nav.compare': 'Compare models',
  'nav.create': 'Create document',
  'nav.research': 'Research',
  'nav.projects': 'Projects',
  'nav.studio': 'Studio',
  'nav.agent': 'AI agent',
  'nav.settings': 'Settings',
  'nav.main': 'Main menu',
  'nav.menu': 'Open or close the menu',
  'nav.tools': 'Tools',
  'nav.conversations': 'Conversation list',
  'nav.developer': 'Code',
  'nav.voice': 'Voice',
  'nav.automation': 'Automation',
  'nav.offline': 'Offline',
  'nav.credits': 'Credits',
  'nav.account': 'Account',

  'settings.language': 'Language',
  'settings.theme': 'Theme',
  'settings.themeDark': 'Dark',
  'settings.themeLight': 'Light',
  'settings.intro': 'Set the language, theme and demo data on this device.',
  'settings.display': 'Display',
  'settings.modes': 'AI modes',
  'settings.modesBody': 'This demo only uses the simulated mode.',
  'settings.modeActive': 'Active',
  'settings.modeOff': 'Not enabled in this demo',

  'providers.title': 'Real AI providers',
  'providers.intro':
    'AI Hub is not connected to any provider yet. All answers are simulated, and nothing is sent to a provider.',
  'providers.why':
    'A provider can only be used once the highest cost of each task can be calculated, its terms are clear, and its use is approved.',
  'providers.off': 'Not available',
  'providers.openai':
    'Tax and the fee for paying the provider are not certain, so the highest cost cannot be calculated yet.',
  'providers.anthropic':
    'Tax is not certain, and it is not clear yet whether its terms cover an app like this one.',
  'providers.gemini':
    'It is not clear yet whether its terms cover an app like this one, and the fee for paying the provider is not certain.',
  'providers.openrouter':
    'Tax is not certain, and the terms and prices of each model have not been checked completely.',
  'providers.checked': 'Main reasons, checked on {day}. Prices and terms can change.',

  'mode.mock': 'Demo · simulated',
  'mode.local': 'Local AI',
  'mode.live': 'Live AI',
  'mode.mockNotice':
    'Interactive demo – simulated results. No AI model is called and nothing is charged.',
  'mode.concept': 'Concept',

  'billing.demoCredit': 'Demo credits',
  'billing.balance':
    '{credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'billing.estimate':
    'Estimated usage: {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'billing.estimateLoading': 'Calculating the estimate…',
  'billing.estimateChanged':
    'The estimate is now {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}. The task has not run. Press Run task again to accept it.',
  'billing.breakdown': 'Estimate details',
  'billing.breakdownItem':
    '{part}: {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'billing.lowBalance': 'Your demo credit balance is low.',
  'billing.itemInput': 'Instructions',
  'billing.itemOutput': 'Answer',
  'billing.itemTool': 'Tool',
  'billing.itemOther': 'Other',
  'billing.noRealMoney': 'Demo credits have no cash value and cannot unlock Live mode.',

  'home.title': 'What would you like to work on?',
  'home.intro': 'Write a task to try the workflow with a sample answer.',
  'view.researchIntro': 'A sample report with sample sources. No web search takes place.',
  'view.documentsIntro':
    'Prepared sample files. Their content is not created from your instructions.',
  'view.studioIntro': 'Prepared sample images, videos and audio. No new media is created.',
  'view.developerIntro': 'A sample of how coding help could work. No code is run.',
  'view.agentIntro': 'A simulated agent on a sample site. No real site is opened or changed.',
  'view.voiceIntro':
    'A sample voice interaction. This task does not use the microphone. To fill in the instructions by voice, choose Speak.',
  'view.automationIntro':
    'A sample scheduled task. It creates no schedule, and no task runs on its own. Schedules for your workflows are under Schedules.',
  'view.conversationsIntro': 'All conversations stored on this device.',
  'view.projectsIntro': 'Keep related conversations and notes together.',
  'view.unavailable':
    'The simulation for this section is not available yet. You can look at the layout, but you cannot run a task.',

  'composer.promptLabel': 'Your instructions',
  'composer.placeholder': 'Ask, compare, or create anything…',
  'composer.hint': 'Enter to run, Shift + Enter for a new line, Escape to stop.',
  'composer.model': 'Model',
  'composer.emptyPrompt': 'Enter a task to run the demo.',
  'composer.taskMode': 'How to answer',
  'composer.modeAsk': 'One answer',
  'composer.modeCompare': 'Side by side (AI Arena)',
  'composer.modeCouncil': 'Joint answer (AI Council)',
  'composer.compareHint': 'Each model answers the same instructions. No winner is chosen.',
  'composer.councilHint':
    'One model writes a draft, one critiques it and one writes the synthesis.',
  'composer.secondModel': 'Second model',
  'composer.critiqueModel': 'Critique model',
  'composer.synthesisModel': 'Synthesis model',
  'composer.modelUnavailable': '{name} (not available: {reason})',
  'composer.modelBlocked': 'The selected model is not available. Choose another one to run a task.',
  'model.mode_disabled': 'this mode is switched off',
  'model.not_verified': 'not checked yet',
  'model.missing_price': 'its price is not known',
  'model.not_installed': 'not installed',
  'model.not_authorized': 'no permission yet',
  'model.unlisted': 'not in the list',
  'composer.thirdModel': 'Third model',
  'composer.noThirdModel': 'No third model',
  'composer.thirdBlocked':
    'The third model is already chosen for another answer or is not available. Choose another one, or choose no third model.',
  'tier.economy': 'Economy',
  'tier.balanced': 'Balanced',
  'tier.frontier': 'Frontier',
  'suggestion.legend': 'How to choose the model',
  'suggestion.manual': 'Manual',
  'suggestion.title': 'Suggested model',
  'suggestion.loading': 'Looking for a suggestion…',
  'suggestion.lowestCost':
    '{count, plural, one {Only {count, number} model can do this task.} other {{count, number} models can do this task, and this one costs the least.}}',
  'suggestion.lowestCostInTier': 'This model costs the least in the {tier} tier for this task.',
  'suggestion.cost':
    'At most {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}} for one answer.',
  'suggestion.sampleNote':
    'The tiers and prices of the models in this simulation are only samples.',
  'suggestion.noneCapable':
    'No model can do this task right now. Change the task or its output format, or ask for a suggestion again later.',
  'suggestion.noneInTier':
    'No model in the {tier} tier can do this task. AI Hub does not take another tier instead. Choose another tier, or choose a model yourself.',
  'suggestion.failed':
    'The suggestion could not be loaded. Ask for it again, or choose a model yourself.',
  'suggestion.retry': 'Ask for a suggestion again',
  'suggestion.changed':
    'The suggested model has changed. Check the model and its cost before you run the task.',
  'suggestion.changedNotice':
    'The suggested model has changed, so the task has not run. Check the model and its cost, then run the task again.',
  'review.label': 'Answer check',
  'review.none': 'No check',
  'review.hint':
    'After the answer is complete, this second model checks it. Its cost is included in the estimate.',
  'review.blocked':
    'The model for the check is not available, or it is the one that answers. Choose another one, or choose no check.',
  'review.note':
    'A model that checks an answer can be wrong too. Here the check is only simulated, so the answer above has not really been checked.',
  'review.failed': 'The check failed, so the answer above has not been checked. That answer stays.',
  'answer.cost':
    'Cost: {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'answer.failedNote': 'This model failed to answer, and no other model took its place.',
  'composer.format': 'Output format',
  'composer.attachment': 'Sample attachment',
  'composer.noAttachment': 'No attachment',
  'composer.useNotes': 'Use project notes',
  'composer.project': 'Project: {name}',
  'format.docx': 'Report (DOCX)',
  'format.xlsx': 'Spreadsheet (XLSX)',
  'format.pptx': 'Slides (PPTX)',
  'format.pdf': 'PDF document',
  'format.image': 'Image',
  'format.video': 'Short video',
  'format.audio': 'Short audio',
  'sample.title': 'Sample tasks',
  'sample.description': 'Choose one to fill in the instructions. The task does not run yet.',
  'sample.study_plan': 'Make a 7-day study plan for a statistics exam.',
  'sample.sales_report': 'Create a monthly sales report for Kedai Kopi Arunika.',
  'sample.cost_comparison':
    'Explain the difference between fixed and variable costs, using a coffee shop as an example.',
  'sample.earlier_opening': 'Should Kedai Kopi Arunika open earlier? Give reasons and risks.',
  'sample.coffee_habits': 'Summarize coffee drinking habits in the fictional city of Arunika.',
  'sample.tasting_poster':
    'Create a poster for a coffee tasting event in a simple illustration style.',
  'sample.event_form':
    'Fill in the event registration form on the sample site with the name Peserta Contoh.',
  'sample.monday_summary': 'Create a sales summary every Monday at 08:00.',
  'sample.insufficient_credits': 'Show the sample message for insufficient credits.',

  'run.start': 'Run task',
  'run.stop': 'Stop',
  'run.running': 'Simulation running…',
  'run.completed':
    'Simulation complete. {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}} used.',
  'run.cancelled': 'Simulation stopped. No demo credits were used.',
  'run.deleted':
    'The conversation was deleted. Its task was stopped and no demo credits were used.',
  'run.timedOut':
    'The simulation stopped because the time limit was reached. No demo credits were used.',
  'run.overBudget':
    'The simulation stopped because the credit limit was reached. No demo credits were used.',
  'run.steps': 'Task steps',
  'run.step': 'Step {current} of {total}',
  'run.again': 'Answer again',
  'stage.planning': 'Planning',
  'stage.outlining': 'Outlining',
  'stage.writing': 'Writing',
  'stage.building_file': 'Preparing the sample file',
  'stage.checking_file': 'Checking the file',
  'stage.collecting_sources': 'Collecting sample sources',
  'stage.reading_sources': 'Reading sample sources',
  'stage.rendering': 'Preparing the sample media',
  'stage.opening_page': 'Opening the sample page',
  'stage.reading_page': 'Reading the sample page',
  'stage.submitting_form': 'Submitting the sample form',
  'stage.running_checks': 'Running simulated checks',
  'stage.transcribing': 'Preparing the sample transcript',
  'stage.speaking': 'Preparing the sample voice',
  'stage.running_step': 'Running a simulated step',
  'stage.other': 'Working on the simulated task',
  'council.draft': 'Draft',
  'council.critique': 'Critique',
  'council.synthesis': 'Synthesis',
  'council.review': 'Review by another model',

  'history.title': 'Conversation',
  'empty.history': 'No conversations yet.',
  'history.count':
    '{count, plural, one {{count, number} message saved on this device} other {{count, number} messages saved on this device}}',
  'history.you': 'You',
  'history.sentAt': 'Sent {time}',
  'history.simulatedBadge': 'Simulated',
  'history.stopped': 'Stopped, not complete',
  'history.failed': 'Failed, not complete',
  'history.attached': 'Attachment: {name}',
  'history.untitled': 'Untitled conversation',
  'history.delete': 'Delete conversation: {title}',
  'history.deleteTitle': 'Delete this conversation?',
  'history.deleteBody':
    'All messages in it will be deleted from this device. A task running in this conversation will be stopped. This cannot be undone.',
  'history.deleteConfirm': 'Delete conversation',
  'history.deleted': 'Conversation deleted.',
  'question.edit': 'Edit question',
  'question.editLabel': 'New question',
  'question.editHint':
    'The previous version and its answers stay saved. The model and the way to answer are the ones selected for the next task.',
  'question.send': 'Run new version',
  'question.versions': 'Question versions',
  'question.version': 'Version {current, number} of {total, number}',
  'question.previous': 'Previous version',
  'question.next': 'Next version',
  'citation.title': 'Sample sources',
  'citation.note': 'These are sample sources. Their addresses do not exist on the internet.',
  'tool.succeeded': 'Simulated action completed',
  'tool.failed': 'Simulated action failed',
  'tool.denied': 'Action not carried out',

  'artifact.title': 'Sample files',
  'artifact.description': 'These files are fixed samples, not AI results.',
  'artifact.meta':
    '{extension} · {bytes, plural, one {{bytes, number} byte} other {{bytes, number} bytes}}',
  'result.download': 'Download',
  'artifact.downloadNamed': 'Download {name}',
  'artifact.downloaded': '{name} downloaded.',
  'document.simulated': 'Simulated result. Not made by an AI model.',
  'document.missingCharacters': 'Some characters cannot be shown in this PDF.',
  'document.chartLabel': 'Category',
  'document.speakerNotes': 'Speaker notes',
  'media.imageTitle': 'Simulated image {number, number}',
  'media.audioTitle': 'Simulated audio',
  'media.videoTitle': 'Sample video',
  'media.imageFacts':
    'Image {number, number} of {count, number}, {width, number} × {height, number} pixels.',
  'media.audioFacts':
    'Length: {seconds, plural, one {{seconds, number} second} other {{seconds, number} seconds}}. It holds tones made with code.',
  'media.videoFacts':
    'A fixed sample of {seconds, plural, one {{seconds, number} second} other {{seconds, number} seconds}}, without sound.',
  'artifact.sample': 'Simulated sample',
  'artifact.origin': 'Origin: a sample file included with this demo.',
  'artifact.missing': 'The sample file was not found.',
  'artifact.preview': 'Preview {name}',
  'artifact.previewHide': 'Close preview of {name}',
  'artifact.previewAlt': 'Preview of the sample file {name}',

  'about.title': 'About AI Hub',
  'about.logoAlt': 'AI Hub logo',
  'about.licenses': 'Third-party licenses',
  'about.storage':
    'Tasks, drafts, projects, workflows, schedules, custom instructions and preferences are stored only on this device. The data is not encrypted and is not sent anywhere.',

  'reset.action': 'Delete demo data',
  'reset.title': 'Delete demo data?',
  'reset.body':
    'Conversations, drafts, projects, notes, custom instructions, workflows and their runs, schedules, saved consent and the demo credit balance on this device will be deleted. The language returns to Bahasa Indonesia, the theme returns to dark and the introduction is shown again. This cannot be undone.',
  'reset.confirm': 'Delete data',
  'reset.cancel': 'Cancel',
  'reset.done': 'Demo data deleted.',
  'reset.elsewhere': 'Demo data was deleted in another tab.',
  'reset.elsewhereStopped': 'Demo data was deleted in another tab. The running task was stopped.',
  'onboarding.step': 'Step {current} of {total}',
  'onboarding.welcomeTitle': 'Welcome to AI Hub',
  'onboarding.welcomeBody':
    'This is an interactive demo. All answers and results in it are prepared simulations, not live answers from AI models.',
  'onboarding.languageHint':
    'You can change the language at any time. Your tasks will not be lost.',
  'onboarding.dataTitle': 'Demo data is stored on this device',
  'onboarding.dataBody':
    'Tasks, drafts, projects, workflows, schedules, custom instructions and preferences are stored only on this device and are not sent anywhere. The data is not encrypted, so other people who use this device may be able to open it.',
  'onboarding.dataWarning':
    'Use sample data. Do not enter passwords, personal data or confidential documents.',
  'onboarding.dataDelete': 'You can delete all demo data in Settings.',
  'onboarding.startTitle': 'Start with a sample task',
  'onboarding.startBody':
    'You can see the estimated demo credits before a task runs. Demo credits have no cash value.',
  'onboarding.trySample': 'Try a sample task',
  'onboarding.openWorkspace': 'Open the workspace',
  'onboarding.next': 'Continue',
  'onboarding.back': 'Back',
  'onboarding.skip': 'Skip',
  'onboarding.replay': 'View the introduction again',

  'approval.title': 'Review action',
  'approval.deny': 'Deny',
  'approval.approve': 'Approve action',
  'approval.intro':
    'The simulated agent asks for your approval. This action only takes place on a sample site.',
  'approval.action': 'Action',
  'approval.destination': 'Destination',
  'approval.cost': 'Highest cost',
  'approval.costValue':
    '{credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'approval.expires': 'Valid until',
  'approval.expiresNote': 'Without your decision, the action is not carried out.',
  'approval.stopTask': 'Stop the task',
  'approval.approved': 'You approved the action',
  'approval.denied': 'You denied the action',
  'approval.expired': 'The approval expired',
  'action.submit_sample_form': 'Submit the registration form on the sample site',

  'consent.title': 'Data usage consent',
  'consent.memoryTitle': 'Save project notes and custom instructions?',
  'consent.memoryBody':
    'If you agree, your project notes and custom instructions are stored on this device. Notes are shown in the same project. A task uses them only if they are chosen for that task. Nothing is sent anywhere.',
  'consent.memoryChange':
    'You can withdraw this consent in Settings. All saved notes and custom instructions are then deleted from this device.',
  'consent.memoryAllow': 'Agree and save',
  'consent.memoryDecline': 'Do not save',
  'consent.memoryDeclined': 'The note was not saved. You can still use this project.',
  'consent.memoryStatusOn': 'You agreed to save project notes and custom instructions on {time}.',
  'consent.memoryStatusOff':
    'There is no consent to save project notes and custom instructions. You are asked when you save them.',
  'consent.withdraw': 'Withdraw consent',
  'consent.withdrawTitle': 'Withdraw consent for notes and custom instructions?',
  'consent.withdrawBody':
    'All saved project notes and custom instructions will be deleted from this device. Tasks that are using them will be stopped. This cannot be undone.',
  'consent.withdrawConfirm': 'Withdraw and delete everything',
  'consent.withdrawn': 'Consent withdrawn. Project notes and custom instructions were deleted.',
  'project.newTitle': 'Create a project',
  'project.name': 'Project name',
  'project.create': 'Save project',
  'project.created': 'Project created.',
  'project.empty': 'No projects yet.',
  'project.delete': 'Delete project: {name}',
  'project.deleteTitle': 'Delete this project?',
  'project.deleteBody':
    'Its notes and conversations will also be deleted from this device. A task running in this project will be stopped. This cannot be undone.',
  'project.deleteConfirm': 'Delete project',
  'project.deleted': 'Project deleted.',
  'project.back': 'All projects',
  'project.newTask': 'New task in this project',
  'project.conversations': 'Project conversations',
  'project.noConversations': 'There are no conversations in this project yet.',
  'project.missing': 'This project no longer exists.',
  'note.title': 'Project notes',
  'note.empty': 'No notes yet.',
  'note.label': 'New note',
  'note.save': 'Save note',
  'note.saved': 'Note saved.',
  'note.delete': 'Delete note: {text}',
  'note.deleteTitle': 'Delete this note?',
  'note.deleteBody': 'This note will be deleted from this device. This cannot be undone.',
  'note.deleteConfirm': 'Delete note',
  'note.deleted': 'Note deleted.',

  'nav.workflows': 'Workflows',
  'workflow.intro': 'Save steps that you use often, and run them one after the other.',
  'workflow.empty': 'No workflows yet. Create one, or open the example and change it.',
  'workflow.new': 'New workflow',
  'workflow.openExample': 'Open the example',
  'workflow.saved': 'Saved workflows',
  'workflow.back': 'All workflows',
  'workflow.missing': 'This workflow no longer exists.',
  'workflow.steps': '{count, plural, one {{count, number} step} other {{count, number} steps}}',
  'workflow.unsaved': 'Not saved',
  'workflow.unsavedNotice':
    'A workflow that you changed is not saved. Save it or discard the changes before you close AI Hub.',
  'workflow.continueEditing': 'Continue editing: {title}',
  'workflow.untitled': 'Untitled workflow',
  'workflow.open': 'Prepare',
  'workflow.openNamed': 'Prepare to run: {title}',
  'workflow.edit': 'Edit',
  'workflow.editNamed': 'Edit workflow: {title}',
  'workflow.delete': 'Delete workflow: {title}',
  'workflow.deleteTitle': 'Delete this workflow?',
  'workflow.deleteBody':
    'This saved workflow will be deleted. Its runs and their conversations stay. If the text of its steps is in them, it stays there until you delete them. This cannot be undone.',
  'workflow.deleteConfirm': 'Delete workflow',
  'workflow.deletedNotice': 'Workflow deleted.',
  'workflow.savedNotice': 'Workflow saved.',
  'workflow.limit':
    'You have saved {count, number} workflows, and that is the limit. Delete one to save a new one.',
  'workflow.newTitle': 'New workflow',
  'workflow.exampleTitle': 'Example workflow',
  'workflow.editTitle': 'Edit workflow',
  'workflow.exampleNote': 'This example is not saved yet. Change it as you like, then save it.',
  'workflow.name': 'Name of the workflow',
  'workflow.stepsTitle': 'Steps',
  'workflow.priceNote':
    'The price beside a model is for one answer. Creating a file costs more. You see the full cost of every step before you run the workflow.',
  'workflow.stepNumber': 'Step {number}',
  'workflow.stepNamed': 'Step {number}: {title}',
  'workflow.stepTitle': 'Title of the step',
  'workflow.stepKind': 'Kind of step',
  'workflow.kindAsk': 'One answer',
  'workflow.kindCompare': 'Side by side (AI Arena)',
  'workflow.kindCouncil': 'Joint answer (AI Council)',
  'workflow.kindCreate': 'Create a document',
  'workflow.kindApproval': 'Wait for my approval',
  'workflow.approvalHint':
    'The workflow stops here until you continue or end it. No credits are used or held while it waits.',
  'workflow.compareHint': 'This step gives several answers, so other steps cannot use its result.',
  'workflow.promptTitle': 'Instructions of the step',
  'workflow.promptHint':
    'Build the instructions from your text, the input given at the start and the results of other steps. Input and results are put in as data, not as commands.',
  'workflow.partText': 'Part {number}: text',
  'workflow.partInput': 'Part {number}: input given at the start',
  'workflow.partResult': 'Part {number}: result of another step',
  'workflow.partInputHint': 'You give the input each time you run this workflow.',
  'workflow.chooseResult': 'Choose a step',
  'workflow.addText': 'Add text',
  'workflow.addInput': 'Add input',
  'workflow.addResult': 'Add a step result',
  'workflow.partUp': 'Move part {part} of step {step} up',
  'workflow.partDown': 'Move part {part} of step {step} down',
  'workflow.partRemove': 'Remove part {part} from step {step}',
  'workflow.waitsFor': 'Run after these steps are complete',
  'workflow.removedStep': 'A step that was removed',
  'workflow.addStep': 'Add a step',
  'workflow.stepLimit': 'A workflow has at most {count, number} steps.',
  'workflow.stepUp': 'Move step {number} up',
  'workflow.stepDown': 'Move step {number} down',
  'workflow.stepRemove': 'Remove step {number}',
  'workflow.save': 'Save workflow',
  'workflow.discard': 'Discard changes',
  'workflow.discardTitle': 'Discard these changes?',
  'workflow.discardBody': 'The changes that are not saved will be lost.',
  'workflow.keepEditing': 'Keep editing',
  'workflow.changedElsewhere':
    'This workflow was changed or deleted in another tab. If you save, the version on this screen takes its place.',
  'workflow.faultsTitle': 'The workflow cannot be saved yet',
  'workflow.faultName': 'Give this workflow a name.',
  'workflow.faultStepTitle': 'Give this step a title.',
  'workflow.faultText': 'Write at least one text that says what this step has to do.',
  'workflow.faultLong':
    'The text of this step is too long. The limit is {limit, number} characters for all text parts together.',
  'workflow.faultSame': 'Choose different models for this comparison.',
  'workflow.faultReview': 'The check has to be done by another model.',
  'workflow.faultModel': 'Choose an available model for this step.',
  'workflow.faultMissing':
    'This step uses or waits for a step that was removed. Choose another step, or remove that part.',
  'workflow.faultChoose': 'Choose the step whose result you want to use.',
  'workflow.faultNoResult':
    'This step uses the result of a comparison or an approval, and neither gives one answer. Choose another step.',
  'workflow.faultNotWaited':
    'This step uses the result of step {number}, so it has to run after that step is complete.',
  'workflow.faultCircle':
    'These steps wait for each other, so none of them can begin: {steps}. Change the choice “Run after these steps are complete”.',
  'workflow.faultOther': 'Something here cannot be saved. Check all steps, then try again.',
  'workflow.startTitle': 'Run: {title}',
  'workflow.startIntro': 'Check the order and the cost first. Nothing runs until you accept it.',
  'workflow.simulated':
    'In this simulation, every answer is a prepared sample. It does not use your input or the results of other steps.',
  'workflow.whileOpen':
    'The workflow runs while AI Hub is open. If you close it, the workflow goes on when you open AI Hub again.',
  'workflow.input': 'Input for this workflow',
  'workflow.inputHint': 'At most {limit, number} characters. Use sample data.',
  'workflow.check': 'Check the order and the cost',
  'workflow.checking': 'Checking…',
  'workflow.inputMissing': 'Give the input first.',
  'workflow.planTitle': 'What will run',
  'workflow.planNote': 'Nothing has run, and nothing is stored or held yet.',
  'workflow.stepCost':
    'At most {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'workflow.stepCostUnknown': 'The cost of this step could not be calculated: {reason}',
  'workflow.models': 'Models: {names}',
  'workflow.showPrompt': 'Show the instructions that are sent',
  'workflow.promptNote':
    'What stands between the signs ⟦ and ⟧ is data. The results of other steps are filled in while the workflow runs.',
  'workflow.inputCut': 'The input is too long for this step. Only its beginning is sent.',
  'workflow.total':
    'All steps together: at most {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}.',
  'workflow.totalUnknown':
    'The cost of some steps is not known, so this workflow cannot run yet. Correct those steps, or check again later.',
  'workflow.aboveBalance':
    'Your balance is {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}, which is less than the highest cost of this workflow. It may stop on the way.',
  'workflow.stepAboveBalance':
    'One step needs up to {needed, plural, one {{needed, number} demo credit} other {{needed, number} demo credits}}, but your balance is {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}. This workflow cannot run yet. Choose a cheaper model for that step, or check again when your balance is higher.',
  'workflow.balanceUnknown':
    'Your newest balance could not be read, so the workflow has not started and no credits were used. Try again.',
  'workflow.balanceChanged':
    'Your balance has just changed, so the workflow has not started. Check the cost, then accept it again.',
  'workflow.accept':
    'Accept at most {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}} and run',
  'workflow.acceptNote':
    'Each step is calculated again before it starts. If it would go above this amount, the workflow stops.',
  'workflow.checkFailed': 'The workflow could not be checked now. {reason}',
  'workflow.runLimit':
    'Too many workflows are still running or waiting. Finish or stop one of them.',
  'workflow.runs': 'Workflow runs',
  'workflow.runsNote':
    'AI Hub keeps at most {count, number} runs. The oldest finished run is deleted first.',
  'workflow.runMissing': 'This workflow run no longer exists.',
  'workflow.statusPending': 'Not started',
  'workflow.statusRunning': 'Running',
  'workflow.statusWaiting': 'Waiting for your decision',
  'workflow.statusCompleted': 'Completed',
  'workflow.statusFailed': 'Failed',
  'workflow.statusSkipped': 'Skipped',
  'workflow.statusCancelled': 'Stopped',
  'workflow.statusInterrupted': 'Interrupted',
  'workflow.startedAt': 'Started {time}',
  'workflow.progress': '{done} of {total} steps are complete.',
  'workflow.spent':
    'Used {used, plural, one {{used, number} demo credit} other {{used, number} demo credits}} of at most {accepted, plural, one {{accepted, number} demo credit} other {{accepted, number} demo credits}} that you accepted.',
  'workflow.spentUnknown':
    'The cost of some steps is not certain. It counts as the highest possible amount: {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}.',
  'workflow.stepUsed':
    '{credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}} used',
  'workflow.stepUsedUnknown': 'Cost not certain',
  'workflow.shownInput': 'Input',
  'workflow.resultCut': 'This data was too long and was cut in the instructions: {names}.',
  'workflow.stop': 'Stop the workflow',
  'workflow.stopping': 'Stopping…',
  'workflow.decisionTitle': 'Continue this workflow?',
  'workflow.decisionBody':
    'Check the results so far. If you continue, the next steps use credits up to the amount that you accepted.',
  'workflow.continue': 'Continue',
  'workflow.end': 'End here',
  'workflow.changedNotice':
    'This workflow has changed, perhaps in another tab. Check where it stands now.',
  'workflow.interrupted':
    'The workflow was interrupted because the service or the storage could not be used. Everything that is stored stays, and no step is paid for twice.',
  'workflow.resume': 'Try to go on',
  'workflow.failedAccepted':
    'This step did not start, because it could cost more than you accepted.',
  'workflow.failedCredits': 'This step did not start, because you do not have enough demo credits.',
  'workflow.failedLimits':
    'This step was not run. There are not enough demo credits, the limit for everyone has been reached, or {count, number} tasks are already unfinished. Check the Credits page and your tasks, then try again.',
  'workflow.failedResult':
    'A result that this step needs is gone or has changed, so it did not start.',
  'workflow.failedUnknown': 'It is not certain what became of this step, so the workflow stopped.',
  'workflow.answerGone': 'The answer of this step no longer exists.',
  'workflow.toConversation': 'Open its conversation',
  'workflow.runAgain': 'Run again',
  'workflow.runDelete': 'Delete this run',
  'workflow.runDeleteTitle': 'Delete this workflow run?',
  'workflow.runDeleteBody':
    'Only this run will be deleted, not its workflow or conversation. If your input or the text of a step is in the conversation, it stays there until you delete the conversation. This cannot be undone.',
  'workflow.runDeleted': 'Workflow run deleted.',
  'workflow.bannerRunning': 'The workflow “{title}” is running.',
  'workflow.bannerWaiting': 'The workflow “{title}” is waiting for your decision.',
  'workflow.bannerInterrupted': 'The workflow “{title}” was interrupted.',
  'workflow.bannerOpen': 'Show the workflow',
  'workflow.withConversation':
    '{count, plural, one {This conversation belongs to a workflow. {count, number} workflow run will also be deleted: {names}. If it is still running, it is stopped. The saved steps stay.} other {This conversation belongs to a workflow. {count, number} workflow runs will also be deleted: {names}. Those that are still running are stopped. The saved steps stay.}}',
  'workflow.exampleName': 'From an idea to a short proposal',
  'workflow.exampleStep1': 'Collect the considerations',
  'workflow.exampleText1':
    'Write five things to consider for the following business idea. Name the opportunities and the risks.',
  'workflow.exampleStep2': 'Agree on a recommendation',
  'workflow.exampleText2':
    'Use the following considerations to write one clear recommendation with its reasons.',
  'workflow.exampleStep3': 'Check the recommendation',
  'workflow.exampleStep4': 'Create the proposal',
  'workflow.exampleText4':
    'Create a one-page proposal from the following recommendation. Use simple language.',

  'instruction.title': 'Custom instructions',
  'instruction.intro': 'Write once how you want AI Hub to answer, and choose it for any task.',
  'instruction.simulated':
    'In this demo, the simulated models are given your custom instructions but do not read or follow them.',
  'instruction.empty': 'No custom instructions yet.',
  'instruction.count': '{count, number} of {limit, number} custom instructions',
  'instruction.new': 'New custom instructions',
  'instruction.name': 'Name',
  'instruction.text': 'How should AI Hub answer?',
  'instruction.textHint':
    'Example: Answer briefly in simple language. Do not enter passwords or personal data. At most {limit, number} characters.',
  'instruction.default': 'Choose automatically for new conversations',
  'instruction.defaultHint':
    'Only one can be chosen automatically. You can still change it before you run a task.',
  'instruction.defaultBadge': 'Automatic for new conversations',
  'instruction.save': 'Save custom instructions',
  'instruction.saved': 'Custom instructions saved.',
  'instruction.edit': 'Edit custom instructions: {name}',
  'instruction.discard': 'Discard changes',
  'instruction.unsaved':
    'Custom instructions that you changed are not saved. Save them or discard the changes before you close AI Hub.',
  'instruction.needName': 'Enter a name for the custom instructions.',
  'instruction.needText': 'Write the custom instructions.',
  'instruction.limit':
    'You have reached the largest number of custom instructions. Delete one to save new ones.',
  'instruction.declined': 'Nothing was saved. What you entered is still here.',
  'instruction.delete': 'Delete custom instructions: {name}',
  'instruction.deleteTitle': 'Delete these custom instructions?',
  'instruction.deleteBody':
    'The custom instructions “{name}” will be deleted. A task that is using them will be stopped. Answers that already exist stay. This cannot be undone.',
  'instruction.deleteConfirm': 'Delete custom instructions',
  'instruction.deleted': 'Custom instructions deleted.',
  'instruction.manage': 'Manage custom instructions',

  'instruction.choose': 'Custom instructions for this task',
  'instruction.none': 'No custom instructions',
  'instruction.used':
    'This task will use the custom instructions “{name}”. The simulated model does not read or follow them.',
  'instruction.lost':
    'The chosen custom instructions have changed or were deleted. Choose again before you run the task.',
  'context.usedTitle': 'Used for this answer',
  'context.instruction': 'Custom instructions: {name}',
  'context.instructionGone': 'Custom instructions that were deleted',

  'consent.outdated':
    'Your earlier consent does not cover custom instructions. What is already stored stays. Review the new consent to use that data in tasks or to save anything new.',
  'consent.review': 'Review the new consent',
  'consent.outdatedDeclined':
    'Nothing new was saved. Notes and files that already exist stay stored, and your earlier consent is not withdrawn.',

  'temporary.start': 'Start a temporary chat',
  'temporary.title': 'Temporary chat',
  'temporary.what':
    'The questions, the draft and the answers here are not stored in this browser, in your history or in an export.',
  'temporary.ends':
    'This chat ends and cannot be opened again if you reload or close the page, or sign out.',
  'temporary.endsDemo':
    'This chat ends and cannot be opened again if you reload or close the page.',
  'temporary.server':
    'The local server stores the answer for a moment, so that a lost connection can continue. Its text is deleted once this page has it, at the latest 10 minutes after the task ends, or when the server starts again if it was stopped. The record of the task without its text and the credit records stay.',
  'temporary.cost': 'Tasks here still use demo credits.',
  'temporary.without': 'Projects, notes, files and custom instructions are not used here.',
  'temporary.empty': 'No questions in this temporary chat yet.',
  'temporary.end': 'End the temporary chat',
  'temporary.endTitle': 'End the temporary chat?',
  'temporary.endBody':
    'Its questions, draft and answers will be gone from this page. A running task will be stopped. This cannot be undone.',
  'temporary.endConfirm': 'End and delete',
  'temporary.keep': 'Continue the chat',
  'temporary.ended': 'The temporary chat has ended.',
  'temporary.open': 'A temporary chat is still open.',
  'temporary.back': 'Back to the temporary chat',

  'export.action': 'Download conversation (Markdown)',
  'export.note':
    'The file holds every version of the questions and their answers as text. It is made on this device, is not encrypted and is not sent anywhere.',
  'export.running': 'Wait until the task has finished to download this conversation.',
  'export.done': 'Conversation downloaded.',
  'export.failed': 'The conversation could not be downloaded. Try again.',

  'export.simulated':
    'All answers in this file are simulated by AI Hub and are not answers of real AI models.',
  'export.exportedAt': 'Exported on {time}',
  'export.question': 'Question {number, number}',
  'export.version': 'Question {number, number}, version {version, number} of {count, number}',
  'export.follows': 'Follows question {number, number}, version {version, number}',
  'export.answer': 'Simulated answer from {model}',
  'export.unfinished': 'This answer was not finished.',
  'export.noAnswer': 'No answer.',
  'export.fileName': 'conversation',

  'server.documentTitle': 'AI Hub · Local server (simulated)',
  'server.checking': 'Checking the session…',
  'server.unreachableTitle': 'The local server does not answer',
  'server.unreachableBody':
    'This page keeps trying and opens on its own once the server answers. Make sure the local AI Hub server is running on this computer.',
  'server.connectionLost':
    'The local server does not answer. Tasks that have started go on there, and this page reconnects on its own.',
  'server.paused':
    'New tasks are paused for everyone. You can still read your conversations and see your credits.',
  'server.gateTitle': 'Sign in to AI Hub',
  'server.gateIntro': 'This page comes from the local AI Hub server on this computer.',
  'server.gateStorage':
    'Conversations, workflows and schedules stay in this browser after you sign out, and they are not encrypted. Other people who use this browser may be able to read them, even though this page does not show them. Projects, notes, files and custom instructions are stored on the local server.',
  'server.signInTitle': 'You have an account',
  'server.inviteTitle': 'You have an invite',
  'server.invite': 'Invite code',
  'server.inviteHint': 'A code works only once.',
  'server.email': 'Sample email address',
  'server.emailHint':
    'Use an invented address that ends in .test, for example tester@sample.test. Do not enter your real address.',
  'server.name': 'Made-up name',
  'server.password': 'Password',
  'server.passwordHint':
    'At least 12 characters. Do not use a password from another service. A forgotten password cannot be recovered.',
  'server.consentTitle': 'Your data on this server',
  'server.consentBody':
    'The server stores the made-up name, the sample email address, this consent, your projects, the simulated answers (the text of answers in a temporary chat is deleted at the latest 10 minutes after the task ends, or when the server starts again), the files that tasks create and the credit records. Project notes, files and custom instructions are stored only after you agree to that separately. Usage statistics are recorded only if you allow them, and feedback is stored only if you send it. The questions you write for a task are sent to the server to run them, but they are not stored there. You can export and delete your data at any time. The server deletes the account and its content {after, number} days after the access ends. Credit records and the proof of consent stay, with the random number of the account.',
  'server.consentAgree': 'I agree and will only use sample data.',
  'server.redeem': 'Create account',
  'server.signIn': 'Sign in',
  'server.signOut': 'Sign out',
  'server.working': 'One moment…',
  'server.inviteInvalid': 'The invite code is not complete. Copy the whole code.',
  'server.emailInvalid': 'Enter a sample address that ends in .test.',
  'server.passwordInvalid': 'The password must have 12 to 128 characters.',
  'server.passwordMissing': 'Enter your password.',
  'server.nameInvalid': 'Enter a made-up name of at most 80 characters.',
  'server.consentMissing': 'An account can only be created if you agree.',
  'server.redeemRefused':
    'The account could not be created. The invite code may be wrong, used or expired, or the email address may already be taken.',
  'server.signInRefused': 'The email address or the password is wrong.',
  'server.signedOut': 'You have signed out.',
  'server.sessionEnded': 'Your session has ended. Sign in again to continue.',
  'server.accountDeleted': 'Your account was deleted from the server.',
  'server.deletionUnconfirmed': 'The server has not confirmed that your account was deleted.',
  'server.localDeleted':
    'The conversations and other data of that account in this browser were deleted as well.',
  'server.localLeft':
    'Not all data of the account that was deleted on {time} has been removed from this browser yet. Close other AI Hub tabs, then try again.',
  'server.localRetry': 'Delete from this browser',
  'server.localUnconfirmed':
    'The server has not confirmed the deletion of an account that was requested on {time}. The conversations and other data of that account are still in this browser.',
  'server.localUnconfirmedHelp':
    'Try to sign in to that account. If it works, the account was not deleted and you can delete it again. If it does not, you can delete its data from this browser only.',
  'server.localAsk': 'Delete the data of that account from this browser?',
  'server.localWhat':
    'The conversations, drafts, workflows and schedules of that account are stored only in this browser and will be lost. The account on the server with its projects, notes, files and custom instructions is not deleted by this. This cannot be undone.',
  'server.localFailed':
    'The data could not be deleted yet. Close other AI Hub tabs, make sure that the server is running, then try again.',
  'server.localOnlyDeleted':
    'The data of that account in this browser was deleted. The server has not confirmed that the account was deleted as well.',
  'server.creditsIntro': 'All numbers on this page come from the server and are only simulated.',
  'server.creditsLoading': 'Loading credits…',
  'server.creditsAvailable': 'Available',
  'server.creditsHeld': 'Held',
  'server.creditsUsed': 'Used',
  'server.creditsGranted': 'Granted',
  'server.creditsAmount':
    '{credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'server.creditsRefresh': 'Refresh',
  'server.heldTitle': 'Why credits are held',
  'server.heldBody':
    'When a task starts, the server holds its highest estimate. After the task ends, the credits it used are counted and the rest is returned.',
  'server.heldUnknown':
    'If the usage of a task cannot be confirmed, its credits stay held, also after the task has failed or was stopped. Only an administrator can book what was really used. The rest is then returned to you.',
  'server.heldNow':
    '{runs, plural, one {{runs, number} task still holds credits.} other {{runs, number} tasks still hold credits.}}',
  'server.heldNone': 'No credits are held right now.',
  'server.entriesTitle': 'Credit records',
  'server.entriesNote': 'This page shows at most the 100 newest records.',
  'server.entryGrant': 'Granted to this account',
  'server.entryReserve': 'Held for a task',
  'server.entryRelease': 'Returned after a task ended',
  'server.entrySettle': 'Used by a task',
  'server.entryOpen': 'Still held',
  'server.runCredits':
    '{used, plural, one {{used, number} demo credit} other {{used, number} demo credits}} used and {released, plural, one {{released, number} demo credit} other {{released, number} demo credits}} returned.',
  'server.runHeld':
    '{held, plural, one {{held, number} demo credit is} other {{held, number} demo credits are}} still held because the usage could not be confirmed. The Credits page explains why.',
  'server.runCreditsUnknown':
    'The credits of this task could not be read from the server yet. See the Credits page.',
  'server.runCompleted': 'Simulation complete.',
  'server.runStopped': 'Simulation stopped.',
  'server.runTimedOut': 'The simulation stopped because the time limit was reached.',
  'server.runOverBudget': 'The simulation stopped because the credit limit was reached.',
  'server.runDeleted': 'The conversation was deleted and its task was stopped.',
  'server.runNotStored':
    'The question could not be stored in this browser, so its task was stopped on the server.',
  'server.actionMissed':
    'You approved the action, but it was not carried out because the task had ended.',
  'server.actionUnknown':
    'You approved the form, and the task ended while it was being sent. It may have been sent all the same.',
  'server.notStarted':
    'The last task did not reach the server, so it did not run and used no credits. Run it again if you still need it.',
  'server.notEnough':
    'You do not have enough demo credits for this task. Choose a smaller task or see the Credits page.',
  'server.unknownUsage': 'The usage of this task could not be confirmed.',
  'server.noAnswer':
    'The local server did not answer or had a problem. It is safe to try again, because the same task never uses credits twice.',
  'server.unreadable':
    'The data of this account in the browser cannot be read. Delete the data in this browser to start again.',
  'server.accountIntro': 'See, export and delete the data of your simulated account.',
  'server.accountName': 'Name',
  'server.accountRole': 'Role',
  'server.roleTester': 'Tester',
  'server.roleAdmin': 'Administrator',
  'server.accountConsent': 'Consent',
  'server.accountConsentAt': 'Given on {time}',
  'server.accountConsentNone': 'None',
  'server.signOutBody':
    'Tasks that are running are still finished on the server. A paused task stops {minutes, number} minutes after its pause began if nobody continues it. An action that waits for your approval is not carried out if you do not approve it in time.',
  'server.exportTitle': 'Export your data',
  'server.exportBody':
    'One JSON file with the account data on the server, including projects, notes, custom instructions, feedback, usage statistics and the content of all stored files, and the conversations, workflows and schedules in this browser. The file is not encrypted.',
  'server.exportAction': 'Download my data',
  'server.exportDone': 'Your data was downloaded.',
  'server.deleteTitle': 'Delete the account',
  'server.deleteIntro':
    'The account is deleted from the server with its projects, notes, files, feedback and usage statistics. Once the server confirms it, its data is deleted from this browser. Data in other browsers is not deleted.',
  'server.deleteAction': 'Delete my account',
  'server.deleteAsk': 'Delete this account?',
  'server.deleteWhat':
    'The name, email address, password, sessions, answers, projects, notes, files, custom instructions, feedback and usage statistics on the server, and the conversations, workflows and schedules in this browser will be deleted. You cannot sign in again. This cannot be undone.',
  'server.deleteKept':
    'The server keeps the credit records, the version, language and times of the consent, and a record that the account was deleted. They carry only the random number of the account. The mark that the invite was used and the counter of sign-in attempts also stay.',
  'server.deleteRunning':
    'A task is still running. Stop it or wait for it, then delete the account again. Nothing was deleted yet.',
  'server.deleteUnclear':
    'The server did not answer, so it is not clear whether the account was deleted. The data in this browser was not deleted. If you are still signed in when the server answers again, delete the account once more.',
  'server.deleteNotNoted':
    'Nothing was deleted yet. This browser cannot store data right now, so an interrupted deletion could not be finished later. Allow this page to store data or free up storage space, then try again.',
  'server.aboutStorage':
    'The conversations, drafts, workflows, schedules and preferences of this account are stored in this browser without encryption, also after you sign out. The local server on this computer stores the account, projects, notes, files, custom instructions, answers and credits. Nothing is sent to the internet.',
  'server.dataTitle': 'The data is stored on this computer',
  'server.dataDelete': 'On the Account page, you can export all data and delete the account.',
  'server.resetAction': 'Delete data in this browser',
  'server.resetTitle': 'Delete the data in this browser?',
  'server.resetBody':
    'The conversations, drafts, workflows and schedules of this account in this browser will be deleted. The account, projects, notes, files, custom instructions, feedback, usage statistics, answers on the server and credits stay. The language returns to Bahasa Indonesia, the theme returns to dark and the introduction is shown again. This cannot be undone.',
  'server.resetDone': 'The data in this browser was deleted.',
  'server.resetElsewhere': 'The data in this browser was deleted in another tab.',
  'server.resetElsewhereStopped':
    'The data in this browser was deleted in another tab. The running task was stopped.',
  'server.stateReset': 'The data in this browser was deleted. Run the task again.',
  'server.historyDelete':
    'All messages in it will be deleted from this browser. A task running in this conversation will be stopped. Files that tasks have created stay until you delete them. The copy of the answers on the server stays until the account is deleted. This cannot be undone.',
  'server.conversationsIntro': 'All conversations of this account in this browser.',

  'memory.title': 'Project notes and files',
  'memory.askTitle': 'Save project notes, files and custom instructions?',
  'memory.what':
    'If you agree, the local server on this computer stores the notes you write and the files you upload to a project, and your custom instructions. Nothing is sent to the internet.',
  'memory.use':
    'A task uses them only if they are chosen for that task. Every answer shows what was used.',
  'memory.change':
    'You can withdraw this consent at any time, in the project or in Settings. All notes, uploaded files and custom instructions are then deleted from the server.',
  'memory.allow': 'Agree and store',
  'memory.declined':
    'Nothing was saved. What you entered is still here, and you can still use this project.',
  'memory.statusOn':
    'You agreed to storing project notes, files and custom instructions on {time}.',
  'memory.statusOff':
    'There is no consent to store project notes, files and custom instructions. You are asked when you first save a note or custom instructions, or upload a file.',
  'memory.withdrawTitle': 'Withdraw consent for all projects and custom instructions?',
  'memory.withdrawBody':
    'Deleted from the server: {notes, plural, one {{notes, number} note} other {{notes, number} notes}} and {files, plural, one {{files, number} uploaded file} other {{files, number} uploaded files}} in all projects, and {instructions, plural, one {{instructions, number} set of custom instructions} other {{instructions, number} sets of custom instructions}}. Tasks that are using them will be stopped. This cannot be undone.',
  'memory.withdrawConfirm': 'Withdraw and delete everything',
  'memory.withdrawn':
    'Consent withdrawn. All notes, uploaded files and custom instructions were deleted from the server.',
  'memory.answersStay':
    'Answers that repeat something from a note, a file or custom instructions stay in the conversation until you delete that conversation. The copy of the answers on the server stays until the account is deleted.',
  'memory.changed':
    'The consent for project notes, files and custom instructions has changed somewhere else, so this was not carried out. What you entered is still here. Check the consent in Settings, then try again.',
  'memory.choiceLost':
    'The notes, files, custom instructions or their consent have changed. Choose again what may be used before you run the task.',
  'memory.space': 'Your files use {used} of {limit}.',
  'memory.itemGone':
    'This data no longer exists or was changed somewhere else. The page now shows the latest state.',
  'memory.projectLimit':
    'You have reached the largest number of projects. Delete one you do not need, then try again.',
  'memory.noteLimit':
    'You have reached the largest number of notes. Your note is not saved yet. Delete another note, then try again.',
  'memory.noteDelete':
    'This note will be deleted from the server. A task that is using it will be stopped. This cannot be undone.',
  'memory.projectDelete':
    'Deleted together with this project: {notes, plural, one {{notes, number} note} other {{notes, number} notes}} and {files, plural, one {{files, number} file} other {{files, number} files}} from the server, and {conversations, plural, one {{conversations, number} conversation} other {{conversations, number} conversations}} from this browser.',
  'memory.projectDeleteMore':
    'A task running in this project will be stopped. Conversations in other browsers stay, but without a project. Files that tasks have created stay until you delete them. The copy of the answers on the server stays until the account is deleted. This cannot be undone.',
  'memory.deletionWaiting':
    'The deletion of the project “{name}” is not finished, because the server has not answered yet. It continues by itself, also after this page is opened again.',
  'memory.deletionWaitingHere':
    'The deletion of a project is not finished. It continues by itself, also after this page is opened again.',
  'memory.deletionRefused':
    'The server did not delete the project “{name}”. The project and its conversations are still there.',
  'file.title': 'Project files',
  'file.empty': 'No files yet.',
  'file.rules':
    'Text files only: .txt, .md or .csv in UTF-8. At most {size} for each file and {count, number} files for each project.',
  'file.choose': 'Choose files',
  'file.drop': 'You can also drag files into this box.',
  'file.sending': 'Uploading {name}…',
  'file.result':
    '{stored, plural, one {{stored, number} file} other {{stored, number} files}} saved, {failed, number} not saved.',
  'file.waiting': 'Waiting',
  'file.uploading': 'Uploading now',
  'file.stored': 'Saved',
  'file.unsentTitle': 'Uploads',
  'file.retry': 'Try to upload again: {name}',
  'file.retryShort': 'Try again',
  'file.dismiss': 'Remove from the list of uploads: {name}',
  'file.meta': '{kind}, {size}, {time}',
  'file.download': 'Download file: {name}',
  'file.delete': 'Delete file: {name}',
  'file.deleteTitle': 'Delete this file?',
  'file.deleteBody':
    'The file “{name}” will be deleted from the server. A task that is using it will be stopped. This cannot be undone.',
  'file.deleteConfirm': 'Delete file',
  'file.deleted': 'File deleted.',
  'file.wrongKind': 'This kind of file cannot be uploaded. Choose a .txt, .md or .csv file.',
  'file.wrongName':
    'This file name cannot be used. Rename the file without / \\ : * ? " < > | and with at most 150 characters.',
  'file.tooLarge': 'This file is too large. The largest size is {size}.',
  'file.noContent': 'This file is empty.',
  'file.notText':
    'The content of this file is not UTF-8 text. Save it again as UTF-8 text, then try again.',
  'file.unreadable': 'The browser could not read this file. Choose the file again.',
  'file.noRoom': 'There is not enough storage space. Delete another file, then try again.',
  'file.tooMany':
    'This project already has {count, number} files, which is the limit. Delete another file, then try again.',
  'file.noConsent':
    'The file is not saved, because you have not agreed to storing it. Try again to see the question.',
  'file.refused':
    'The server did not accept this file. The project may have been deleted somewhere else.',
  'context.choose': 'Project files for this task',
  'context.limit': 'At most {count, number} files. Only a part of a long file is used.',
  'context.useProject': 'Search the project notes and files',
  'context.title': 'Used from the project',
  'context.none': 'No project notes or files were used.',
  'context.note': 'Note: {text}',
  'context.file': 'File: {name}',
  'context.partial': 'only a part',
  'context.noteGone': 'Deleted note',
  'context.fileGone': 'Deleted file',
  'context.attachedGone': 'Attachment: deleted file',
  'context.unconfirmed': 'Not loaded from the server yet',
  'context.attachedUnconfirmed': 'Attachment: not loaded from the server yet',
  'server.projectsIntro': 'Keep related conversations, notes and files together.',

  'created.title': 'Created files',
  'created.intro':
    'Creates a real Word, Excel, PowerPoint or PDF file. The content is always the same prepared sample and is not made from your instructions, notes or files.',
  'created.mediaIntro':
    'Makes images or audio with code and stores them, or stores a copy of the sample video. The content is not made from your instructions and is not the result of an AI model.',
  'created.listIntro':
    'Files that your tasks have created are stored on the local server until you delete them.',
  'created.empty': 'No created files yet.',
  'created.origin': 'Origin: created by a simulated task, not by an AI model.',
  'created.building': 'Creating the file',
  'created.charge':
    'This task only costs demo credits if the file is finished and stored. If you stop it or it fails before that, it costs nothing. If the server cannot tell what happened, the credits stay reserved.',
  'created.spaceFull':
    'Your storage space is full, so no file can be created right now. Delete files you no longer need, then run the task.',
  'created.storeFull':
    'There was not enough storage space, so no file was created. Delete files you no longer need, then run the task again.',
  'created.deleted': 'This file was deleted.',
  'created.unconfirmed': 'This file is not loaded yet. The page is asking the server for it.',
  'created.deleteBody':
    'The file will be deleted from the server. The answer stays and says that the file was deleted. The name, size and digital fingerprint of the file stay in the record of the task until the account is deleted. This cannot be undone.',
  'created.stay':
    'Files that tasks have created stay. You can delete them on the Create document and Studio pages.',
  'created.previewLoading': 'Loading the preview…',
  'created.previewNote':
    'This preview shows only the text. Layout and charts are in the file itself.',
  'created.previewPartial':
    'This is only a part of the content. Download the file to see all of it.',
  'created.previewFailed': 'The preview could not be loaded. Close it, then open it again.',
  'created.previewEmpty': 'No text here.',
  'created.pageBreak': 'New page',
  'created.sheets': 'Sheets',
  'created.slides': 'Slides',

  'extension.description': 'Sends text that you select on a page to AI Hub on this computer.',
  'extension.title': 'Send text to AI Hub',
  'extension.reading': 'Reading the selected text…',
  'extension.textTitle': 'Text that will be sent',
  'extension.count': 'Characters: {count, number}',
  'extension.removed':
    'Invisible characters left out: {count, number}. What is sent is exactly the text above.',
  'extension.addSource': 'Include the title and address of the page',
  'extension.sourceNote':
    'The address is sent without a user name, a password, and anything after ? or #.',
  'extension.nothingStarts': 'AI Hub only shows this text. No task is started.',
  'extension.send': 'Send to AI Hub',
  'extension.sending': 'Sending to AI Hub…',
  'extension.sent': 'AI Hub now shows the text.',
  'extension.openHub': 'Open AI Hub',
  'extension.noSelection':
    'No text is selected. Select text on the page, then click the AI Hub button again. Text in images and PDF files cannot be read.',
  'extension.tooLong':
    'The selected text is too long: {count, number} characters, and the limit is {limit, number}. Nothing was cut or sent. Select a shorter part, then click the AI Hub button again.',
  'extension.protected':
    'Chrome does not let extensions read this page. Copy the text and paste it into AI Hub yourself.',
  'extension.password':
    'Password fields are never read. Select other text on the page, then click the AI Hub button again.',
  'extension.frame':
    'Your cursor is in a part of the page that comes from another site. Chrome does not let the extension read it. Copy the text and paste it into AI Hub yourself.',
  'extension.notRunning':
    'AI Hub does not answer on port {port}. Start the local AI Hub server, then try again.',
  'extension.signedOut':
    'Nobody is signed in to AI Hub, so the text was not sent. Open AI Hub and sign in, then try again from this page.',
  'extension.noAnswer': 'AI Hub has not confirmed that it received the text. Open AI Hub to check.',
  'extension.notReady':
    'The page on port {port} is not ready to take text. The text was not sent. Open the page to check.',
  'extension.needsAccess':
    'Chrome has not allowed this extension to open AI Hub on this computer yet. You only need to allow it once.',
  'extension.allow': 'Set up access',
  'extension.accessTitle': 'Allow access to AI Hub',
  'extension.accessBody':
    'Chrome will ask whether this extension may read and change your data on 127.0.0.1. That is the address of your own computer, where AI Hub runs.',
  'extension.accessScope':
    "Chrome's permission covers every port of that address. This extension only opens the port of AI Hub.",
  'extension.accessAsk': "Continue to Chrome's question",
  'extension.accessDenied':
    'Access was not given, so no text can be sent to AI Hub. Nothing has changed. You can try again at any time.',
  'extension.accessGranted':
    'Access was given. Go back to your page, then click the AI Hub button again.',
  'extension.accessClose': 'Close this page',
  'extension.port': 'Port of AI Hub',
  'extension.portHint': 'Normally 8787. Change it only if your local server uses another port.',
  'extension.portInvalid': 'Enter a number from 1 to 65535.',
  'extension.portSave': 'Save port',
  'extension.portSaved': 'Port saved.',
  'extension.notSaved': 'This choice could not be saved.',
  'selection.title': 'Text from the browser extension',
  'selection.outside':
    'This text comes from outside AI Hub. Check it before you use it. No task has been started.',
  'selection.source': 'Page it comes from, according to the extension',
  'selection.noSource': 'The page it comes from was not included.',
  'selection.hasText': 'You have already written instructions. Choose what happens to them.',
  'selection.use': 'Put into the instructions',
  'selection.add': 'Add below my text',
  'selection.replace': 'Replace my text',
  'selection.dismiss': 'Discard this text',
  'selection.tooLong':
    'Together with your text, the instructions would be longer than {limit, number} characters. Shorten your text, or replace it with this one.',
  'selection.used': 'The text is now in the instructions. The task has not been started.',
  'selection.dismissed': 'The text from the extension was discarded.',
  'selection.replaced': 'This text replaces the one before, which you had not used yet.',

  'error.title': 'Something went wrong',
  'error.invalidInput': 'The request is not valid. Check your input and try again.',
  'error.notSignedIn': 'You are not signed in, or your session has ended. Sign in to continue.',
  'error.forbidden': 'You do not have permission to do this.',
  'error.modeDisabled': 'This mode is not enabled.',
  'error.runsPaused': 'New tasks are paused for everyone. Try again later.',
  'error.unavailable': 'This feature is not available yet.',
  'error.quotaExceeded': 'Insufficient credits.',
  'error.estimateExpired': 'The estimate has expired. Run the task again.',
  'error.rateLimited': 'Too many requests. Wait a moment and try again.',
  'error.providerTimeout': 'The provider did not respond in time. Try again.',
  'error.providerFailed': 'The provider had a problem. Try again.',
  'error.providerInvalidResponse':
    'The provider sent a response that AI Hub cannot use. Try again.',
  'error.jobCancelled': 'The task was stopped.',
  'error.validationFailed':
    'The demo data on this device cannot be read. Delete the demo data to start again.',
  'error.unknownUsage': 'Usage could not be confirmed yet.',
  'error.serverFailed': 'The server had a problem. Try again in a moment.',
  'error.stateReset': 'The demo data was deleted. Run the task again.',
  'error.appOutdated':
    'A newer version of AI Hub is already in use. Close all AI Hub tabs, then open it again.',
  'error.storage': 'Data cannot be saved on this device. Changes may be lost when the page closes.',
  'error.storageBlockedTitle': 'AI Hub cannot open its storage',
  'error.storageBlockedBody':
    'This demo stores tasks on your device, but its storage is blocked or in use. Allow site data for AI Hub and close other AI Hub tabs, then reload.',
  'error.reload': 'Reload',
  'error.startup': 'AI Hub could not start because its configuration is unsafe or unknown.',
  'error.unexpected': 'An unexpected error occurred. Try again.',
  'feedback.open': 'Give feedback',
  'feedback.title': 'Open the feedback questionnaire?',
  'feedback.body':
    'The questionnaire opens outside AI Hub and needs an internet connection. Conversations, files and other data in the demo are not sent with it.',
  'feedback.voluntary': 'The questionnaire is voluntary and only for people aged 18 or older.',
  'feedback.continue': 'Open questionnaire',
  'feedback.decline': 'Not now',
  'feedback.offline': 'You are offline. Connect to the internet to open the questionnaire.',
  'feedback.notReady': 'The feedback questionnaire is not available yet.',

  'nav.schedules': 'Schedules',
  'schedule.intro':
    'Choose a time for one of your workflows. When it comes, AI Hub asks whether you want to run it.',
  'schedule.never':
    'Nothing starts by itself. AI Hub asks only while it is open, and a workflow starts only after you accept its cost. A time that comes while AI Hub is closed is listed as missed and is not caught up.',
  'schedule.needsWorkflow': 'A schedule needs a saved workflow. Create a workflow first.',
  'schedule.toWorkflows': 'Open workflows',
  'schedule.new': 'New schedule',
  'schedule.saved': 'Saved schedules',
  'schedule.empty': 'No schedules yet.',
  'schedule.back': 'All schedules',
  'schedule.missing': 'This schedule no longer exists.',
  'schedule.limit':
    'You have saved {count, number} schedules, and that is the limit. Delete one to save a new one.',
  'schedule.once': 'Once, on {date} at {time}',
  'schedule.daily': 'Every day at {time}',
  'schedule.weekly': 'Every {days} at {time}',
  'schedule.zone': 'Time zone: {zone}',
  'schedule.next': 'Next: {time}',
  'schedule.noNext': 'No further times.',
  'schedule.on': 'On',
  'schedule.off': 'Off',
  'schedule.turnOn': 'Turn on',
  'schedule.turnOnNamed': 'Turn on schedule: {name}',
  'schedule.turnOff': 'Turn off',
  'schedule.turnOffNamed': 'Turn off schedule: {name}',
  'schedule.edit': 'Edit schedule',
  'schedule.editNamed': 'Edit schedule: {name}',
  'schedule.delete': 'Delete schedule',
  'schedule.deleteNamed': 'Delete schedule: {name}',
  'schedule.deleteTitle': 'Delete this schedule?',
  'schedule.deleteBody':
    'This schedule and the list of its past times will be deleted from this device. The workflow, its runs and their conversations stay. This cannot be undone.',
  'schedule.savedNotice': 'Schedule saved.',
  'schedule.deletedNotice': 'Schedule deleted.',
  'schedule.turnedOn': 'Schedule turned on.',
  'schedule.turnedOff': 'Schedule turned off.',
  'schedule.workflow': 'Workflow',
  'schedule.inputHint':
    'This input is used each time the schedule is run. At most {limit, number} characters. Use sample data.',
  'schedule.repeat': 'Repeat',
  'schedule.repeatOnce': 'Once',
  'schedule.repeatDaily': 'Every day',
  'schedule.repeatWeekly': 'On certain days',
  'schedule.date': 'Date',
  'schedule.weekdays': 'Days',
  'schedule.time': 'Time',
  'schedule.timeZone': 'Time zone',
  'schedule.zoneOwn': 'This computer',
  'schedule.zoneIndonesia': 'Time zones of Indonesia',
  'schedule.zoneOther': 'Other time zones',
  'schedule.previewTitle': 'Next times',
  'schedule.previewZone': 'In the time zone {zone}.',
  'schedule.previewLocal': 'On this computer: {time}',
  'schedule.previewWait': 'Fill in all fields to see the next times.',
  'schedule.save': 'Save schedule',
  'schedule.faultsTitle': 'The schedule cannot be saved yet',
  'schedule.faultWorkflow': 'Choose a workflow.',
  'schedule.faultInput': 'This workflow needs an input. Fill it in.',
  'schedule.faultDate': 'Choose a date.',
  'schedule.faultDays': 'Choose at least one day.',
  'schedule.faultTime': 'Enter a time.',
  'schedule.faultPast': 'This time has passed. Choose a later date or time.',
  'schedule.faultOther': 'Something here cannot be saved. Check all fields, then try again.',
  'schedule.changedElsewhere':
    'This schedule was changed or deleted in another tab. If you save, the version on this screen takes its place.',
  'schedule.openWarning':
    'A time is waiting for your decision. If you change or turn off this schedule, that time is listed as missed.',
  'schedule.unsavedNotice':
    'A schedule that you changed is not saved. Save it or discard the changes before you close AI Hub.',
  'schedule.question': 'The workflow “{title}” is due: {time}. Do you want to run it?',
  'schedule.questions':
    '{count, plural, one {{count, number} schedule is waiting for your decision.} other {{count, number} schedules are waiting for your decision.}}',
  'schedule.questionsOpen': 'Show the schedules',
  'schedule.waiting': 'Waiting for your decision',
  'schedule.run': 'See the cost first',
  'schedule.runNamed': 'See the cost first: {title}, {time}',
  'schedule.skip': 'Skip',
  'schedule.skipNamed': 'Skip: {title}, {time}',
  'schedule.skippedNotice': 'This time was skipped. Nothing was run.',
  'schedule.dueIntro':
    'This schedule was due at {time}. Check the order and the cost first. Nothing runs until you accept it.',
  'schedule.dueInput':
    'This workflow now needs an input, and the schedule has none. Edit the schedule, or run the workflow on its own.',
  'schedule.dueClosed': 'This time can no longer be run or skipped.',
  'schedule.outcomeStarted': 'Run',
  'schedule.outcomeSkipped': 'Skipped',
  'schedule.outcomeMissed': 'Missed',
  'schedule.superseded':
    'The next time of this schedule has come, so the earlier one is listed as missed. Your choice changed nothing.',
  'schedule.alreadyDecided':
    'This time was already decided or missed, perhaps in another tab. Your choice changed nothing.',
  'schedule.changedNotice':
    'The schedule or its workflow has changed. Your choice changed nothing. Check where it stands now.',
  'schedule.goneNotice': 'The schedule or its workflow was deleted. Your choice changed nothing.',
  'schedule.workflowGone':
    'The workflow of this schedule was deleted. Choose another one, then save again.',
  'schedule.history': 'Past times',
  'schedule.historyNote':
    'AI Hub keeps at most {count, number} times. If several times are missed at once, only the last {missed, number} of each schedule are listed.',
  'schedule.historyEmpty': 'No time has been run, skipped or missed yet.',
  'schedule.openRun': 'Open its run: {title}, {time}',
  'schedule.runGone': 'Its workflow run no longer exists.',
  'schedule.withWorkflow':
    '{count, plural, one {{count, number} schedule of this workflow and the list of its past times will also be deleted: {names}.} other {{count, number} schedules of this workflow and the lists of their past times will also be deleted: {names}.}}',

  'media.count': 'Number of images',
  'media.shape': 'Shape',
  'media.square': 'Square (1:1)',
  'media.portrait': 'Portrait (2:3)',
  'media.landscape': 'Landscape (3:2)',
  'media.length': 'Length',
  'media.seconds':
    '{seconds, plural, one {{seconds, number} second} other {{seconds, number} seconds}}',
  'media.images': '{count, plural, one {{count, number} image} other {{count, number} images}}',
  'media.fixedVideo':
    'You always get the same sample video. It is {seconds, number} seconds long and has no sound. The demo credits depend on the length you choose.',
  'media.fixedAudio':
    'You always get the same sample audio. It is {seconds, number} seconds long. The demo credits depend on the length you choose.',
  'media.fixedImage':
    'You always get the same single sample image, in portrait shape. The demo credits depend on the number you choose.',
  'media.tones': 'The audio holds tones made with code, not speech or music.',
  'media.rendering': 'Creating the media',
  'media.finished':
    '{done, number} of {total, plural, one {{total, number} part} other {{total, number} parts}} finished',
  'media.charge':
    'This task only costs demo credits if all its files are finished and stored. If you stop it or it fails before that, no file is stored and it costs nothing. If the server cannot tell what happened, the credits stay reserved.',
  'media.created': 'Created media',

  'voice.read': 'Read answer aloud',
  'voice.stopReading': 'Stop reading',
  'voice.noVoice':
    'No English voice is installed on this computer, so the answer was not read. AI Hub does not use voices that send the text to the internet.',
  'voice.readFailed': 'Reading stopped because the voice on this computer failed. Try again.',
  'voice.speak': 'Speak',
  'voice.finish': 'Finish speaking',
  'voice.cancel': 'Discard what I said',
  'voice.closed': 'Microphone closed.',
  'voice.starting': 'Checking whether speech can be recognized on this computer…',
  'voice.open': 'Microphone open',
  'voice.openHint':
    'Speak, then choose Finish speaking. The microphone closes by itself after {seconds, number} seconds. Escape discards what you said.',
  'voice.closing': 'Closing the microphone. Waiting for the last words…',
  'voice.added':
    'Microphone closed. Your words were added to the instructions. Check them before you run the task.',
  'voice.addedPart':
    'Microphone closed. Only some of the words were added, because the instructions have reached their maximum length.',
  'voice.nothing': 'Microphone closed. No words were recognized.',
  'voice.discarded': 'Microphone closed. Nothing was added.',
  'voice.consentTitle': 'Before you speak',
  'voice.consentLocal':
    'The browser on this computer turns your speech into text. Your voice is not sent anywhere, and AI Hub does not record or store it.',
  'voice.consentMicrophone':
    'The browser also asks for permission to use the microphone. It closes when you finish, when the page is hidden, or after {seconds, number} seconds.',
  'voice.consentWords':
    'Your words are added to the end of the instructions. No task starts. The words are then treated like text that you type.',
  'voice.consentEnds':
    'This agreement holds until the page is closed, you sign out or the data is deleted, and it is not stored.',
  'voice.consentYes': 'Agree and open microphone',
  'voice.packageTitle': 'Download the English speech package?',
  'voice.packageWhy':
    'The browser says that it needs this package to recognize speech on this computer. If the package is already there, the browser does not download it again.',
  'voice.packageSource':
    'The browser downloads a file from its maker, not from AI Hub. The size is not known, and the download can use up your data allowance.',
  'voice.packageNothing':
    'Your voice, your text and your AI Hub data are not sent. As with any download, the maker of the browser can see the language of the package and your internet address.',
  'voice.packageNo': 'Do not download',
  'voice.packageYes': 'Download package',
  'voice.installing': 'The browser is preparing the speech package. The microphone is closed.',
  'voice.installed': 'The speech package is ready. Choose Speak to open the microphone.',
  'voice.installFailed': 'The browser did not prepare the speech package. You can still type.',
  'voice.notDownloaded': 'The package was not downloaded, so the microphone stays closed.',
  'voice.unsupported':
    'This browser cannot make sure that speech is recognized on this computer, so the microphone stays closed. AI Hub does not use services that send your voice.',
  'voice.unavailable':
    'This browser cannot recognize spoken English on this computer, so the microphone stays closed.',
  'voice.downloading': 'The browser is still downloading the speech package. Try again later.',
  'voice.noPermission':
    'The browser does not allow the microphone. You can change this in the site settings of the browser.',
  'voice.noMicrophone': 'No microphone was found, or it cannot be used right now.',
  'voice.failed':
    'Speech could not be recognized this time. The microphone is closed, and nothing was added.',

  'research.intro':
    'Searches practice pages inside AI Hub and writes a report in which every claim has a passage. No real website is opened.',
  'research.sources': 'Pages that were checked',
  'research.used': 'Used',
  'research.unused': 'Read, not used',
  'research.blocked': 'Not opened',
  'research.failed': 'Could not be read',
  'research.whyUnused': 'No part of it fits the report.',
  'research.whyAddress': 'AI Hub may not open this address.',
  'research.whyRedirects': 'This address was redirected too many times.',
  'research.whyNotFound': 'This page was not found.',
  'research.whyTooLarge': 'This page is too large.',
  'research.whyType': 'This is not a page of text.',
  'research.whyTimeout': 'This page did not answer in time.',
  'research.whyLimit': 'The limit of one task was reached.',
  'research.passage': 'Passage: “{text}”',
  'browser.intro':
    'Opens a practice site inside AI Hub with a separate browser that has no window. No real website is opened, and nothing is sent without your approval.',
  'browser.notInstalled':
    'This task needs Chrome, Edge or Chromium on the computer that runs AI Hub, but none was found. AI Hub does not download or install a browser. You can still use every other part of AI Hub, and no demo credits were used.',
  'browser.plan': 'Plan in the browser',
  'browser.log': 'What was done in the browser',
  'browser.needsApproval': 'Needs your approval',
  'browser.open': 'Open {address}',
  'browser.read': 'Read the page',
  'browser.followLink': 'Follow the link “{target}”',
  'browser.fill': 'Fill in “{target}” with “{value}”',
  'browser.screenshot': 'Take a screenshot',
  'browser.submit': 'Send the form with the button “{target}”',
  'browser.planned': 'Not done yet',
  'browser.done': 'Done',
  'browser.denied': 'Not done, because you did not approve it',
  'browser.skipped': 'Not done, because the plan ended before it',
  'browser.blocked': 'Refused by AI Hub',
  'browser.failed': 'Failed',
  'browser.whyAddress': 'This address may not be opened.',
  'browser.whySensitive':
    'AI Hub does not sign in, fill in passwords, pay, buy, transfer, upload or delete.',
  'browser.whyNotFound': 'There is not exactly one on the page.',
  'browser.whyTimeout': 'It ran out of time.',
  'browser.whyLate':
    'It ran out of time. If you had approved it, the form may have been sent all the same.',
  'browser.whyPage': 'The page cannot be used or has changed.',
  'browser.keeps':
    'Finished screenshots stay, also if the task is stopped. You can delete them in the Studio.',
  'browser.approvalIntro':
    'The separate browser asks for your approval. This action only happens on the practice site inside AI Hub.',
  'approval.fields': 'What will be sent',
  'approval.emptyValue': '(empty)',
  'approval.late':
    'This decision no longer counts, because its time ran out or it was already made. Nothing has changed.',
  'pause.action': 'Pause',
  'pause.resume': 'Continue task',
  'pause.waiting': 'The task will stand still before its next step…',
  'pause.on': 'The task is paused.',
  'pause.left': 'Paused. Time left: {time}. After that the task is stopped.',
  'pause.refused':
    'This task cannot be paused now. It may be waiting for your decision, writing its report, or have ended.',
  'pause.over': 'This pause is over, so the task cannot go on.',
  'run.stopAll': 'Stop all tasks in this tab',

  'access.title': 'Your access',
  'access.activeUntil': 'Your access lasts until {time}.',
  'access.daysLeft':
    '{days, plural, one {{days, number} day left.} other {{days, number} days left.}}',
  'access.lastDay': 'Less than 24 hours left.',
  'access.afterEnd':
    'After that you can no longer run tasks or add anything on the server. Until {time}, you can still sign in to read, export and delete your data. Then the server deletes your account and its content.',
  'access.noEnd': "An administrator's access has no end.",
  'access.expired': 'Your access ended on {time}.',
  'access.revoked': 'An administrator ended your access on {time}.',
  'access.stillWorks':
    'You can no longer run tasks or add anything on the server. Until {time}, you can still read, export and delete your data. Then the server deletes your account and its content.',
  'access.soon': 'Your access ends on {time}. Export the data that you want to keep.',
  'access.toAccount': 'Open the Account page',
  'access.noTask': 'New tasks cannot run, because your access has ended.',
  'access.noAdding':
    'Your access has ended, so nothing can be added here. You can still read and delete.',
  'access.length':
    "A tester's access lasts {days, number} days from the day the account is created. After that the account can still be opened for {after, number} days to read, export and delete data. Then the server deletes the account and its content.",
  'reason.accessEnded': 'Your access has ended. You can still read, export and delete your data.',
  'reason.openRuns':
    'You already have {count, number} unfinished tasks, and that is the limit. Wait for one of them or stop it, then try again.',
  'reason.ledgerMismatch':
    'The pause cannot be ended, because the credit amounts on the server do not match their records.',
  'reason.lastAdministrator':
    'This access cannot be ended, because there is no other administrator.',
  'reason.feedbackFull':
    'You have sent as much feedback as the limit allows. Delete one first, then send again.',
  'reason.requestChanged':
    'This task was not run, because its request number was already used for another question. Run the task again.',
  'reason.contentDeleted': 'The text of this answer was already deleted from the server.',
  'nav.admin': 'Administration',
  'admin.intro':
    'Manage the credit limit, the pause and invites, and read feedback and statistics. All numbers come from the server and are only simulated. This page does not show the name, address, questions, answers or files of anybody.',
  'admin.loading': 'Loading data from the server…',
  'admin.loadFailed': 'This data could not be read from the server.',
  'admin.asOf': 'Data from the server on {time}.',
  'admin.stale': 'The newest data could not be read. What you see is the data of {time}.',
  'admin.budgetTitle': 'Credit limit for everyone',
  'admin.period': 'This period runs from {start} to {end}.',
  'admin.periodOver':
    'This period ended on {end}. No new task can start until a new period is created on the computer of the server.',
  'admin.limit': 'Limit',
  'admin.reserved': 'Held for tasks',
  'admin.heldPart': 'Of these, with unknown usage',
  'admin.left': 'Left',
  'admin.share': '{percent, number}% of the limit is used or held.',
  'admin.alert':
    'Warning: at least {percent, number}% of the limit is used or held. A task whose highest estimate is above what is left will be refused.',
  'admin.limitFixed': 'The limit can only be set on the computer of the server, not from any page.',
  'admin.checked': 'Last check on {time}: all amounts match the credit records.',
  'admin.checkedDifferent':
    'The last check on {time} found amounts that do not match the credit records. Periods: {periods, number}. Allowances of people: {allowances, number}. Held credits: {reservations, number}.',
  'admin.checkedBefore':
    'The last check on {time} did not find this yet, but the numbers cannot be right now.',
  'admin.neverChecked': 'These amounts have never been checked.',
  'admin.mismatchTitle': 'The credit amounts do not fit together',
  'admin.mismatch':
    'The numbers here are shown exactly as they are stored, even if they are wrong. New tasks stay paused, and the pause cannot be ended until the numbers are corrected on the computer of the server. No button on this page corrects them.',
  'admin.tasksTitle': "Everyone's tasks",
  'admin.canStart': 'New tasks can start.',
  'admin.pausedByAdmin': 'An administrator has paused new tasks.',
  'admin.pausedByCharge':
    'The server has paused new tasks, because a task reported more usage than the credits held for it. Check the held credits before you end the pause.',
  'admin.pausedByMismatch':
    'The server has paused new tasks, because the credit amounts do not match their records.',
  'admin.pauseMeaning':
    "A pause applies to everyone's new tasks, including yours. Tasks that are already running are still finished. Tasks that have not begun are not run any more.",
  'admin.stopMeaning': '"Stop all tasks" also stops the unfinished ones.',
  'admin.pause': 'Pause new tasks',
  'admin.resume': 'End the pause',
  'admin.stopAll': 'Stop all tasks',
  'admin.stopAsk': 'Stop all tasks now?',
  'admin.stopWhat':
    'New tasks are paused. Every task that is queued, running, paused or waiting for an approval is stopped, including yours. A stopped task cannot be continued.',
  'admin.stopCredits':
    'Finished parts of an answer stay and are charged. Credits with unknown usage stay held.',
  'admin.pauseDone': 'New tasks are paused now.',
  'admin.resumeDone': 'The pause has ended. New tasks can start again.',
  'admin.stopDone':
    'All tasks were stopped. New tasks are paused until an administrator ends the pause.',
  'admin.stopUnsure':
    'The server has not confirmed that all tasks stopped. New tasks may be paused already. Stop all tasks once more.',
  'admin.heldTitle': 'Credits with unknown usage',
  'admin.heldIntro':
    'The server does not know how many credits these tasks used, so all of them stay held. Book what was really used. The rest is returned to the person. The server does not guess and releases nothing by itself.',
  'admin.heldNone': 'There are no credits to book.',
  'admin.heldItem': '{credits} held since {time}',
  'admin.heldUsed': 'Credits really used',
  'admin.numberRange': 'A whole number from {min, number} to {max, number}',
  'admin.numberInvalid': 'Enter a whole number from {min, number} to {max, number}.',
  'admin.settle': 'Book the usage',
  'admin.settleAsk': 'Book this usage?',
  'admin.settleWhat':
    '{used} booked as used and {left} returned to the person. This cannot be changed afterwards.',
  'admin.settleDone': 'The usage was booked.',
  'admin.settleGone':
    'Nothing was booked now. These credits were already booked with another amount or are no longer held.',
  'admin.invitesTitle': 'Invites',
  'admin.inviteRule':
    "An invite works only once. A tester's access lasts {days, number} days from the day the invite is used.",
  'admin.inviteCredits': 'Demo credits for this person',
  'admin.inviteDays': 'For how many days the invite can be used',
  'admin.inviteCreate': 'Create invite',
  'admin.inviteReady': 'The invite was created. Copy its code now, because it is shown only once.',
  'admin.inviteNumber': 'Invite number: {number}',
  'admin.inviteNumberHint':
    "Note this number with the person's name, outside of AI Hub. It tells you whose access you end.",
  'admin.inviteCopy': 'Copy code',
  'admin.inviteCopied': 'The code was copied.',
  'admin.inviteNotCopied': 'The code could not be copied. Select it and copy it yourself.',
  'admin.inviteHide': 'Hide code',
  'admin.inviteUnsure':
    'The server did not answer. The invite may have been created, but its code cannot be shown any more. Check the list below and cancel that invite before you create a new one.',
  'admin.invitesNone': 'No invites yet.',
  'admin.stateOpen': 'Not used yet',
  'admin.stateExpired': 'Expired',
  'admin.stateRevoked': 'Cancelled',
  'admin.stateUsed': 'Used',
  'admin.stateEnded': 'Access ended',
  'admin.inviteFacts': '{credits}, created on {time}',
  'admin.inviteUntil': 'Can be used until {time}',
  'admin.accessUntil': 'Access lasts until {time}',
  'admin.accessEnded': 'Access ended on {time}',
  'admin.accessNoEnd': 'Access of an administrator, without an end',
  'admin.cancelInvite': 'Cancel invite',
  'admin.endAccess': 'End access',
  'admin.cancelAsk': 'Cancel this invite?',
  'admin.cancelWhat':
    'Its code can no longer be used. This cannot be undone. If somebody has just used it, their access is ended.',
  'admin.endAsk': "End this person's access?",
  'admin.endWhat':
    'This person is signed out on all devices at once, and their unfinished tasks are stopped. They can still sign in for {days, number} days to read, export and delete their data. The access cannot be restored.',
  'admin.cancelDone': 'The invite was cancelled.',
  'admin.endDone': 'The access was ended.',
  'admin.endUnsure':
    'The server has not confirmed the result. If the list already shows that the access has ended, the server stops the remaining tasks by itself in a short time. If not, try again.',
  'server.limitReached':
    'You do not have enough demo credits for this task, or the limit for everyone has been reached. Choose a smaller task or see the Credits page.',
  'statistics.title': 'Usage statistics',
  'statistics.ask': 'May we count your use?',
  'statistics.what':
    'For each task that starts after you agree, we record the day, the kind of task, the mode, how it ended, how long it took and the credits. The record uses a random number, not your name.',
  'statistics.not':
    'Questions, answers, files, addresses and the name of the model are not recorded. Temporary chats are never counted.',
  'statistics.who':
    'The administrator sees how many people agreed and totals of at least {count, number} people, never the records of one person. Because few people take part, a change in the totals can sometimes still give a hint about one person.',
  'statistics.keep':
    'The records are deleted after {days, number} days, when your account is deleted, or at once when you switch this off. The choice affects nothing else.',
  'statistics.yes': 'Yes, count my use',
  'statistics.no': 'No',
  'statistics.isOff': 'Your use is not counted.',
  'statistics.isOn': 'Your use has been counted since {time}.',
  'statistics.stop': 'Switch off and delete the records',
  'statistics.onDone': 'Your use is now being counted.',
  'statistics.admin': "An administrator's use is never counted.",
  'statistics.offDone':
    'The statistics are switched off, and all records of your use were deleted.',
  'nav.feedback': 'Feedback',
  'feedback.sendTitle': 'Send feedback',
  'feedback.sent':
    'Only the rating and the text you write here are sent, with the version and language of this explanation. Conversations, files and technical data are not included.',
  'feedback.reader':
    'The administrator reads it with its day, without your name. If your words show who you are, the reader may recognize you.',
  'feedback.careful': 'Do not write personal data, passwords or anything confidential.',
  'feedback.keep':
    'Feedback is kept until you delete it or until the content of your account is deleted.',
  'feedback.rating': 'How useful is AI Hub to you?',
  'feedback.rate1': '1, not useful',
  'feedback.rate2': '2, not very useful',
  'feedback.rate3': '3, fairly useful',
  'feedback.rate4': '4, useful',
  'feedback.rate5': '5, very useful',
  'feedback.text': 'Your words (may be left empty)',
  'feedback.length': '{used, number} of {limit, number} characters',
  'feedback.noRating': 'Choose a rating first.',
  'feedback.tooLong': 'The text is too long. At most {limit, number} characters.',
  'feedback.sendDone': 'Your feedback was sent.',
  'feedback.sendUnsure':
    'The server did not answer, so it is not clear whether it received this feedback. Send it again: the same feedback is not stored twice.',
  'feedback.mineTitle': 'Feedback that you sent',
  'feedback.mineNone': 'No feedback is stored.',
  'feedback.noWords': 'No words',
  'feedback.delete': 'Delete the feedback from {time}',
  'feedback.deleteAsk': 'Delete this feedback?',
  'feedback.deleteWhat':
    'This feedback is deleted from the server, also for the administrator, who may have read it already. This cannot be undone.',
  'feedback.deleteConfirm': 'Delete the feedback',
  'feedback.deleteDone': 'The feedback was deleted.',
  'admin.totalsTitle': 'Usage statistics',
  'admin.totalsPeople':
    '{people, plural, =0 {No tester has agreed to be counted yet.} one {{people, number} tester has agreed to be counted.} other {{people, number} testers have agreed to be counted.}}',
  'admin.totalsRules':
    'Only days that are over (in UTC) are counted, at most {days, number} days back. Groups of fewer than {count, number} people are not shown.',
  'admin.totalsHeld':
    'A task whose usage is unknown counts with 0 credits, also after its usage was recorded.',
  'admin.totalsHint':
    'These numbers name nobody, but a change in them can give a hint about one person.',
  'admin.totalsNone': 'There is no group that can be shown yet.',
  'admin.totalsPersons': 'People',
  'admin.totalsTasks': 'Tasks',
  'admin.totalsCredits': 'Credits',
  'admin.totalsSeconds': 'Duration (median)',
  'admin.seconds':
    '{seconds, plural, one {{seconds, number} second} other {{seconds, number} seconds}}',
  'admin.feedbackTitle': 'Feedback from testers',
  'admin.feedbackIntro':
    'Each piece of feedback is shown with its day (UTC), without a name. Do not try to find out who wrote it.',
  'admin.feedbackNone': 'There is no feedback yet.',
  'admin.feedbackItem': 'Rating {rating, number} of 5, {day}',
  'access.browserKeeps':
    'The server does not delete the conversations, workflows and schedules in this browser. You can delete them yourself.',
  'server.localPast':
    'The access of an account ended long ago, and the server should have deleted that account after {time}. The conversations and other data of that account are still in this browser.',
  // Real AI answers (P7-07). Only the page of the server shows them.
  'nav.real': 'Real AI',
  'real.title': 'Real AI answers',
  'real.intro':
    'Here you can see whether a real question can be asked and how much real money was used. All other tasks in AI Hub stay simulated.',
  'real.stateTitle': 'Current state',
  'real.on': 'On. A real question can be asked.',
  'real.off': 'Off. No real question can be asked now.',
  'real.provider': 'Provider',
  'real.firstDay': 'First day',
  'real.lastDay': 'Last day',
  'real.day': '{day} (Jakarta time)',
  'real.limit': 'Approved amount',
  'real.used': 'Already used',
  'real.reserved': 'Reserved',
  'real.held': 'Part of it whose cost is not known yet',
  'real.heldCount':
    '{amount} for {count, plural, one {{count, number} question} other {{count, number} questions}}',
  'real.left': 'Still available',
  'real.calls': 'Questions already sent',
  'real.callsOf': '{used, number} of at most {limit, number}',
  'real.moneyNote':
    'All amounts on this page are real money in rupiah. Demo credits are not part of them.',
  'real.fixed':
    'An approval can only be made on the server computer. This page cannot make, raise or extend one.',
  'real.askLink': 'Ask a real question',
  'real.openPage': 'Open the Real AI page',
  'real.reason.not_configured':
    'The server was not started for real AI, or its key cannot be used. The person who runs the server has to check this on the server computer.',
  'real.reason.not_approved':
    'There is no approval to use real money yet. It has to be made on the server computer.',
  'real.reason.stopped':
    'This approval was ended and cannot be used again. To go on, a new approval has to be made on the server computer.',
  'real.reason.ledger_mismatch':
    "The records of real money do not match, or the provider billed more than was reserved. An administrator has to compare them with the provider's bill.",
  'real.reason.paused':
    'All new tasks are paused, simulated ones too. Wait until an administrator ends the pause.',
  'real.reason.outside_period':
    'It is outside the approved time, or the time left is too short for one question. See the first and last day on the Real AI page.',
  'real.reason.calls_used':
    'All approved questions have been used. To go on, a new approval has to be made on the server computer.',
  'real.reason.amount_used':
    'The whole approved amount is used or reserved. If a cost is not known yet, an administrator can book its bill. If there is none, a new approval has to be made on the server computer.',
  'real.reason.price_incomplete':
    'The price, the exchange rate or the tax is missing or too old. It has to be updated on the server computer.',
  'real.reason.cost_not_bounded':
    'The highest cost of this model cannot be proven, so nothing is sent. The model and its price have to be checked on the server computer.',
  'real.reason.busy':
    'Another real question is still running. Wait until it has finished, then try again.',
  'real.reason.other_account':
    'This account cannot ask real questions. Simulated tasks still work.',
  'real.reason.other_model':
    'The approved model has changed, so nothing was sent. Check the cost once more.',
  'real.reason.above_accepted':
    'The highest cost is now above what you accepted, so nothing was sent. Check the new cost before you send the question.',
  'real.reason.above_remaining':
    'The highest cost of one question is above what is left of the approved amount, so nothing was sent. If a cost is not known yet, an administrator can book its bill. If there is none, a new approval has to be made on the server computer.',
  'real.choice': 'Kind of answer',
  'real.choiceSimulated': 'Simulated',
  'real.choiceReal': 'Real AI',
  'real.choiceHint':
    'Real AI uses real money. This choice goes back to simulated after one question and when the page is reloaded.',
  'real.notice':
    'Real AI mode: this question will be sent over the internet and paid for with real money.',
  'real.sent':
    'Only this question goes to {provider} in the USA, with the fixed rules of AI Hub, which also name the language of this page. No file, note, web page, custom instruction or earlier message is sent.',
  'real.kept': '{provider} may keep it for up to 30 days to check for abuse.',
  'real.unavailable':
    'Not available with real AI: files, projects, notes, custom instructions, answer checks, comparisons, the AI council, workflows and tools.',
  'real.leftOut':
    'The other choices you made for the simulation are not sent. They are still there when you go back to simulated.',
  'real.question': 'Your question for real AI',
  'real.newConversation': 'Every real question starts a new conversation.',
  'real.check': 'Check the cost',
  'real.confirmTitle': 'Send this question to {provider}?',
  'real.confirmHighest': 'Highest cost: {amount}',
  'real.confirmUsual':
    'The real cost is usually much lower. The highest cost stays reserved until the real one is known.',
  'real.confirmStop': 'If you stop the answer, it may still cost money.',
  'real.send': 'Send, at most {amount}',
  'real.running': 'The real question is being answered…',
  'real.stop': 'Stop the answer',
  'real.stopNote':
    'Stopping may not stop the cost, because the provider may already have the question.',
  'real.badge': 'Real AI',
  'real.headerBadge': 'Real AI · real money',
  'real.conversation':
    'The answer in this conversation comes from real AI and was paid for with real money. AI answers can be wrong, so check what matters.',
  'real.oneQuestion': 'This conversation holds one real question. To ask again, start a new task.',
  'real.cost': 'Cost {amount}',
  'real.costNotHere':
    'The cost of this question is not recorded here and may not be zero. The Real AI page shows what was used and reserved.',
  'real.cutOff':
    'This answer is not complete. The AI stopped because the answer reached the greatest length.',
  'real.ended.completed': 'The real answer is finished.',
  'real.ended.cutOff': 'The real answer ended before it was complete.',
  'real.ended.stopped': 'The real answer was stopped.',
  'real.ended.deleted': 'The conversation was deleted, so the real answer was stopped.',
  'real.ended.timedOut': 'The provider did not finish the answer in time.',
  'real.ended.off': 'The real answer was stopped, because the use of real money was ended.',
  'real.ended.failed': 'The provider gave no complete answer.',
  'real.ended.notStored':
    'The question could not be stored in this browser, so the real answer was stopped.',
  'real.costKnown': 'It really cost {amount}.',
  'real.costUnknown':
    'The cost is not known yet. {amount} stays reserved until an administrator books the bill.',
  'real.costNone': 'The question was not sent to the provider, so it cost nothing.',
  'real.costUnclear': 'The cost is not certain and may not be zero. See the Real AI page.',
  'real.lostStart':
    'It is not certain whether the last real question was sent. See the number of questions and the reserved money on the Real AI page before you ask again.',
  'real.endTitle': 'End the approval',
  'real.endBody': 'Once it is ended, no real question can start under this approval again.',
  'real.endAsk': 'End this approval for good?',
  'real.endWhat':
    'A real question that is running is stopped, but it may still cost money. This applies at once and cannot be undone.',
  'real.endConfirm': 'End for good',
  'real.endDone': 'The approval was ended for good.',
  'real.endUnsure':
    'The server has not confirmed that this approval has ended. Try again until this page shows it.',
  'real.heldTitle': 'Costs that are not known yet',
  'real.heldIntro':
    "The cost of these questions is not certain, so their highest cost stays reserved. The provider's records are in dollars: read the amount without tax there, convert it to rupiah with the “real bill” command on the server computer, then book it here. The server does not guess.",
  'real.heldNone': 'There is no cost to book.',
  'real.heldItem': '{amount} reserved since {time}',
  'real.heldReported': 'The provider named {amount}, but that amount is not certain.',
  'real.heldNotReported': 'The provider named no usable amount.',
  'real.heldEarlier': 'This question belongs to an earlier approval.',
  'real.billed': 'Real bill in rupiah',
  'real.billedHint':
    'Write the number without thousands separators. Use a point for fractions, for example 18.25.',
  'real.billedInvalid':
    'This amount cannot be read. Write a number without thousands separators, for example 1250 or 18.25. Exactly three digits after the point are not accepted, because they could mean thousands. Add a zero, for example 18.2500.',
  'real.settle': 'Book the bill',
  'real.settleAsk': 'Book this bill?',
  'real.settleWhat':
    '{billed} is booked as used money, and {left} is no longer reserved. This cannot be changed again.',
  'real.settleZero':
    "You are booking that this question cost nothing. Do this only if the provider's records show it.",
  'real.settleAbove':
    '{billed} is more than the {amount} that was reserved. The full amount is booked all the same, and the current approval ends at once and for good. This cannot be changed again.',
  'real.settleDone': 'The bill was booked.',
  'real.settleGone':
    'Nothing was booked now. This bill was already booked with another amount or is no longer reserved.',
  'real.exportNotice':
    'The answer in this file comes from real AI and was paid for with real money.',
  'real.exportAnswer': 'Real AI answer from {model}',
  'real.exportAccount': 'The file also has the real AI answers and their cost in rupiah.',
  'real.deleteCost': 'Deleting the conversation does not bring back real money that was used.',
  'real.deleteKept': 'The records of real money also stay on the server, without your name.',
  'real.settingsState': 'Depends on the approval, see the Real AI page',
  'real.settingsProviders':
    'Only a question that you ask with the choice Real AI is sent to the approved provider. All other answers are simulated and nothing of them is sent.',
  'real.aboutStorage':
    'The conversations, drafts, workflows, schedules and preferences of this account are stored in this browser without encryption, also after you sign out. The local server on this computer stores the account, projects, notes, files, custom instructions, answers, credits and the records of real money. Of your tasks, only questions for real AI are sent to the internet. If you use your voice, the explanation shown before you speak applies.',
  'real.aboutMoney': 'Demo credits have no monetary value and cannot pay for real AI.',
  'real.usedOpen': '{amount}, without the costs that are not known yet',
  'real.unfinished': 'Not complete',
  'real.welcome':
    'The answers in AI Hub are prepared simulations, unless you choose real AI. Real AI uses real money, and you are always asked about the highest cost first.',
} as const satisfies MessageCatalog;
