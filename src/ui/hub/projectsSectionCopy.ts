export const PROJECTS_SECTION_COPY = Object.freeze({
  showAll: 'Show All Projects',
  filteredEmpty: (tags: readonly string[]) => {
    const clause = tags.length === 1
      ? `the ${tags[0]} color tag`
      : `the ${tags.join(', ')} color tags`;
    return `No projects match ${clause}.`;
  },
});
