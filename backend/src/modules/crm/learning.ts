import type { BusinessModule } from '../../registry/action-registry.ts';
import type { Tx } from './operations.ts';
import { workspace, name, body, names, check, z, user, contact, instant, stamp } from './workspace.ts';

const section = z.object({ id: name, name });
export const courses = workspace('M40', 'courses', 'Course', 'courseId', {
  description: body, sections: z.array(section), instructorId: name.nullable(), prerequisites: names,
});
const criteria = z.enum(['view', 'quiz', 'assignment']);
const lessons = workspace('M41', 'lessons', 'Lesson', 'lessonId', {
  courseId: name, sectionId: name, content: body, assetId: name.nullable(), releaseAt: z.string().nullable(), criteria,
});
const enrollments = workspace('M42', 'enrollments', 'Enrollment', 'enrollmentId', {
  courseId: name, contactId: name, expiresAt: z.string().nullable(), completed: names, certificate: name.nullable(),
});
const courseKey = z.strictObject({ courseId: name });
const lessonKey = z.strictObject({ lessonId: name });
const enrollmentKey = z.strictObject({ enrollmentId: name });
async function editable(tx: Tx, id: string) {
  const course = await courses.get(tx, id);
  check(course.status !== 'archived', 'Course archived');
  return course;
}
async function validateGraph(tx: Tx, root: string, ids: string[]) {
  const seen = new Set<string>();
  async function visit(id: string) {
    check(id !== root, 'Circular prerequisite');
    if (seen.has(id)) return;
    seen.add(id);
    for (const next of (await editable(tx, id)).prerequisites) await visit(next);
  }
  for (const id of ids) await visit(id);
}
const c = courses.action;
export const coursesModule: BusinessModule = {
  id: 'M40', key: 'courses', name: 'Courses', description: 'Learning programs, instructors, ordered sections and prerequisites.',
  actions: [
    c(1,'create','Create course','Start a draft training program.', z.strictObject({ name, description: body }), courses.row,
      (tx,d) => courses.create(tx,{ ...d, status:'draft', sections:[], prerequisites:[], instructorId:null })),
    c(2,'get','Get course details','Read sections and learning requirements.',courseKey,courses.row,(tx,d)=>courses.get(tx,d.courseId)),
    courses.browse(3,'search','Search courses'),
    c(4,'update','Update course details','Rename or edit the course overview.',courseKey.extend({ name:name.optional(), description:body.optional() }),courses.row,
      async(tx,{courseId,...changes})=>{
        check(Object.keys(changes).length>0,'Provide course changes');
        return courses.save(tx,await editable(tx,courseId),changes);
      }),
    c(5,'add_section','Add course section','Append an ordered chapter with a stable ID.',courseKey.extend({name}),courses.row,
      async(tx,d)=>{
        const row=await editable(tx,d.courseId);
        return courses.save(tx,row,{sections:[...row.sections,{id:crypto.randomUUID(),name:d.name}]});
      }),
    c(6,'reorder','Reorder course sections','Supply every section ID once in the new sequence.',courseKey.extend({sectionIds:names}),courses.row,
      async(tx,d)=>{
        const row=await editable(tx,d.courseId);
        check(row.sections.length===d.sectionIds.length && row.sections.every(s=>d.sectionIds.includes(s.id)),'Use all section IDs');
        return courses.save(tx,row,{sections:d.sectionIds.map(id=>row.sections.find(s=>s.id===id)!)});
      }),
    c(7,'assign_instructor','Assign course instructor','Select an active platform user.',courseKey.extend({userId:name}),courses.row,
      async(tx,d)=>{
        await user(tx,d.userId);
        return courses.save(tx,await editable(tx,d.courseId),{instructorId:d.userId});
      }),
    c(8,'prerequisites','Set course prerequisites','Replace required courses and reject dependency cycles.',courseKey.extend({courseIds:names}),courses.row,
      async(tx,d)=>{
        await validateGraph(tx,d.courseId,d.courseIds);
        return courses.save(tx,await editable(tx,d.courseId),{prerequisites:d.courseIds});
      }),
    c(9,'publish','Publish course','Open a structured course for enrollment.',courseKey,courses.row,
      async(tx,d)=>{
        const row=await editable(tx,d.courseId);
        check(row.sections.length>0,'Add a section first');
        for(const id of row.prerequisites) check((await editable(tx,id)).status==='published','Publish prerequisites first');
        return courses.save(tx,row,{status:'published'});
      },courses.review('Publish course')),
    c(10,'archive','Archive course','Close a course to new learners.',courseKey,courses.row,
      async(tx,d)=>{
        check(!(await courses.all(tx)).some(r=>r.status!=='archived' && r.prerequisites.includes(d.courseId)),'Remove prerequisite links first');
        return courses.save(tx,await editable(tx,d.courseId),{status:'archived'});
      },courses.review('Archive course')),
  ],
};

async function verifySection(tx: Tx, courseId:string, sectionId:string) {
  check((await editable(tx,courseId)).sections.some(s=>s.id===sectionId),'Section outside course');
}
const l=lessons.action;
export const lessonsModule: BusinessModule = {
  id:'M41',key:'lessons',name:'Lessons',description:'Course material, release times, media and completion criteria.',
  actions:[
    l(1,'create','Create lesson','Add draft material to a course section.',courseKey.extend({sectionId:name,name,content:body}),lessons.row,
      async(tx,d)=>{
        await verifySection(tx,d.courseId,d.sectionId);
        return lessons.create(tx,{...d,status:'draft',assetId:null,releaseAt:null,criteria:'view'});
      }),
    l(2,'get','Get lesson details','Inspect lesson content and availability.',lessonKey,lessons.row,(tx,d)=>lessons.get(tx,d.lessonId)),
    lessons.browse(3,'search','Search lessons'),
    l(4,'update','Update lesson content','Replace the lesson body.',lessonKey.extend({content:body}),lessons.row,
      async(tx,d)=>lessons.save(tx,await lessons.get(tx,d.lessonId),{content:d.content})),
    l(5,'attach','Attach lesson media','Link an existing media file or detach with null.',lessonKey.extend({assetId:name.nullable()}),lessons.row,
      async(tx,d)=>{
        if(d.assetId) check(!!await tx.mediaFile.findUnique({where:{id:d.assetId}}),'Missing media file');
        return lessons.save(tx,await lessons.get(tx,d.lessonId),{assetId:d.assetId});
      }),
    l(6,'move','Move lesson to course section','Move within the same program.',lessonKey.extend({sectionId:name}),lessons.row,
      async(tx,d)=>{
        const row=await lessons.get(tx,d.lessonId);
        await verifySection(tx,row.courseId,d.sectionId);
        return lessons.save(tx,row,{sectionId:d.sectionId});
      }),
    l(7,'schedule','Set lesson release schedule','Set the earliest completion time or clear it.',lessonKey.extend({releaseAt:instant.nullable()}),lessons.row,
      async(tx,d)=>lessons.save(tx,await lessons.get(tx,d.lessonId),{releaseAt:d.releaseAt})),
    l(8,'criteria','Set lesson completion criteria','Require a view, passed quiz or accepted assignment.',lessonKey.extend({criteria}),lessons.row,
      async(tx,d)=>lessons.save(tx,await lessons.get(tx,d.lessonId),{criteria:d.criteria})),
    ...(['publish','unpublish'] as const).map((key,i)=>l(9+i,key,i?'Unpublish lesson':'Publish lesson',
      'Change availability of material in the course.',lessonKey,lessons.row,async(tx,d)=>{
        const row=await lessons.get(tx,d.lessonId);
        await editable(tx,row.courseId);
        return lessons.save(tx,row,{status:i?'draft':'published'});
      },lessons.review(i?'Unpublish lesson':'Publish lesson'))),
  ],
};

async function active(tx: Tx,id:string) {
  const row=await enrollments.get(tx,id);
  check(row.status==='active' && (!row.expiresAt || row.expiresAt>stamp()),'Enrollment inactive or expired');
  await contact(tx,row.contactId);
  return row;
}
async function progress(tx:Tx,id:string) {
  const row=await enrollments.get(tx,id);
  const required=(await lessons.all(tx)).filter(r=>r.courseId===row.courseId && r.status==='published');
  const completed=required.filter(r=>row.completed.includes(r.id)).length;
  return {completed,total:required.length,percent:required.length?Math.floor(100*completed/required.length):0};
}
const e=enrollments.action;
export const enrollmentsModule: BusinessModule = {
  id:'M42',key:'enrollments',name:'Enrollments',description:'Learner access, progress and completion certificates.',
  actions:[
    e(1,'enroll','Enroll learner in course','Give a contact access after checking required certificates.',courseKey.extend({contactId:name}),enrollments.row,
      async(tx,d)=>{
        const course=await editable(tx,d.courseId);
        const learner=await contact(tx,d.contactId);
        check(course.status==='published','Publish the course first');
        const prior=(await enrollments.all(tx)).filter(r=>r.contactId===d.contactId);
        check(!prior.some(r=>r.courseId===d.courseId && r.status!=='revoked' && (!r.expiresAt || r.expiresAt>stamp())),'Existing enrollment');
        check(course.prerequisites.every(id=>prior.some(r=>r.courseId===id && r.certificate)),'Complete prerequisites first');
        return enrollments.create(tx,{...d,name:(learner.firstName+' · '+course.name).slice(0,200),status:'active',completed:[],certificate:null,expiresAt:null});
      }),
    e(2,'get','Get enrollment details','Inspect learner access and completed lessons.',enrollmentKey,enrollments.row,(tx,d)=>enrollments.get(tx,d.enrollmentId)),
    enrollments.browse(3,'search','Search enrollments'),
    e(4,'set_expiry','Set enrollment expiry','Set a UTC cutoff or clear with null.',enrollmentKey.extend({expiresAt:instant.nullable()}),enrollments.row,
      async(tx,d)=>{
        const row=await enrollments.get(tx,d.enrollmentId);
        check(row.status!=='revoked','Enrollment revoked');
        return enrollments.save(tx,row,{expiresAt:d.expiresAt});
      }),
    ...(['suspend','resume','revoke'] as const).map((key,i)=>e(5+i,key,['Suspend enrollment','Resume enrollment','Revoke enrollment'][i]!,
      'Change learner access while preserving completion records.',enrollmentKey,enrollments.row,async(tx,d)=>{
        const row=await enrollments.get(tx,d.enrollmentId);
        check(i===2?row.status!=='revoked':row.status===(i?'suspended':'active'),'Invalid enrollment transition');
        return enrollments.save(tx,row,{status:['suspended','active','revoked'][i]!});
      },i===1?undefined:enrollments.review(i?'Revoke enrollment':'Suspend enrollment'))),
    e(8,'complete','Record lesson completion','Record verified completion using the configured criterion.',enrollmentKey.extend({lessonId:name,evidence:criteria}),enrollments.row,
      async(tx,d)=>{
        const row=await active(tx,d.enrollmentId);
        const lesson=await lessons.get(tx,d.lessonId);
        check(lesson.courseId===row.courseId && lesson.status==='published' && (!lesson.releaseAt || lesson.releaseAt<=stamp()),'Lesson unavailable');
        check(d.evidence===lesson.criteria,'Completion criterion unmet');
        return row.completed.includes(lesson.id)?row:enrollments.save(tx,row,{completed:[...row.completed,lesson.id]});
      }),
    e(9,'progress','Get learner progress','Calculate completion across published lessons.',enrollmentKey,z.object({completed:z.int(),total:z.int(),percent:z.int()}),(tx,d)=>progress(tx,d.enrollmentId)),
    e(10,'certificate','Issue course completion certificate','Issue one local certificate after all published lessons are complete.',enrollmentKey,enrollments.row,
      async(tx,d)=>{
        const row=await active(tx,d.enrollmentId);
        check((await progress(tx,row.id)).percent===100,'Course incomplete');
        return row.certificate?row:enrollments.save(tx,row,{certificate:crypto.randomUUID()});
      },enrollments.review('Issue certificate')),
  ],
};
